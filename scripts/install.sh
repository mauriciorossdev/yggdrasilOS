#!/bin/sh
# Installs the latest Yggdrasil release on macOS (Apple silicon or Intel) or
# Linux (x86_64):
#
#   curl -LsSf https://yggdrasil-os.dev/install.sh | sh
#
# Run it again to update. The installers aren't code signed, so running this
# means trusting this repository's releases. The sha512 check catches a broken or
# incomplete download, not a tampered release. Windows: scripts/install.ps1.
#
# Overrides:
#   YGG_FEED     release files (default the latest GitHub release)
#   YGG_APP      macOS: where to install (default /Applications/yggdrasil-desktop.app,
#                or ~/Applications when /Applications isn't writable)
#   YGG_NO_OPEN  macOS: 1 = don't open the app afterwards
set -eu

BUNDLE_ID="com.yggdrasil.desktop"
APP_NAME="yggdrasil-desktop.app"

die() { echo "Error: $*" >&2; exit 1; }

DEFAULT_FEED="https://github.com/mauriciorossdev/yggdrasilOS/releases/latest/download"

plist() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null; }

running() {
  ps -Awwo command= | awk -v bin="$1/Contents/MacOS/yggdrasil-desktop" \
    '$0 == bin || index($0, bin " ") == 1 { found = 1 } END { exit !found }'
}

# Gateways an earlier version left behind when it died: our binary, but with no
# parent and no window to quit.
orphaned_gateways() {
  ps -Awwo pid=,ppid=,command= | awk -v bin="$1/Contents/MacOS/yggdrasil-desktop" '
    { pid = $1; ppid = $2; sub(/^ *[0-9]+ +[0-9]+ +/, "") }
    ppid == 1 && index($0, bin " ") == 1 && /\/@yggdrasil\/cli\/dist\/index\.js gateway$/ { print pid }'
}

close_orphaned_gateways() {
  pids=$(orphaned_gateways "$1")
  [ -n "$pids" ] || return 0
  echo "Closing background processes left by a previous Yggdrasil session..."
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ -n "$(orphaned_gateways "$1")" ] || return 0
    sleep 1
  done
  die "couldn't close them. Run: kill -9 $(orphaned_gateways "$1" | tr '\n' ' ')"
}

cleanup() {
  if [ -n "${tmp:-}" ]; then rm -rf "$tmp"; fi
  if [ -n "${part:-}" ]; then rm -f "$part"; fi
  if [ -n "${app:-}" ]; then
    rm -rf "$app.new"
    # Interrupted between the two renames: put the previous app back.
    if [ -d "$app.old" ] && [ ! -d "$app" ]; then mv "$app.old" "$app"; fi
  fi
}

install_mac() {
  # hw.optional.arm64 stays 1 in a terminal running under Rosetta; uname -m doesn't.
  # Intel Macs don't have it.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=arm64; else arch=x64; fi

  feed="${YGG_FEED:-$DEFAULT_FEED}"
  if [ -n "${YGG_APP:-}" ]; then
    app="$YGG_APP"
  elif [ -w /Applications ]; then
    app="/Applications/$APP_NAME"
  else
    app="$HOME/Applications/$APP_NAME"
  fi
  if [ -e "$app" ]; then
    [ "$(plist "$app" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "$app exists and isn't Yggdrasil"
    close_orphaned_gateways "$app"
    ! running "$app" || die "Yggdrasil is open. Quit it and run this again."
  fi
  mkdir -p "$(dirname "$app")"

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/yggdrasil-install.XXXXXX")
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP

  yml=$(curl -fsSL "$feed/latest-mac.yml") || die "couldn't read the latest release"
  version=$(printf '%s\n' "$yml" | awk '$1 == "version:" { print $2; exit }')
  zip=$(printf '%s\n' "$yml" | awk -v end="-$arch-mac.zip" '$1 == "-" && $2 == "url:" && substr($3, length($3) - length(end) + 1) == end { print $3; exit }')
  sha=$(printf '%s\n' "$yml" | awk -v zip="$zip" '$1 == "-" && $2 == "url:" { on = ($3 == zip) } on && $1 == "sha512:" { print $2; exit }')
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "unreadable version in latest-mac.yml"
  [ -n "$zip" ] || die "Yggdrasil $version has no build for this Mac ($arch)"
  printf '%s' "$zip" | grep -Eq '^[A-Za-z0-9._-]+-mac\.zip$' || die "unreadable file name in latest-mac.yml"
  [ -n "$sha" ] || die "latest-mac.yml has no hash for $zip"

  echo "Downloading Yggdrasil $version..."
  curl -fL --progress-bar -o "$tmp/$zip" "$feed/$zip" || die "download failed"
  [ "$(openssl dgst -sha512 -binary "$tmp/$zip" | base64 | tr -d '\n')" = "$sha" ] ||
    die "hash mismatch; nothing was installed"

  mkdir "$tmp/stage"
  # ditto, not unzip: it keeps the framework symlinks the app needs.
  ditto -x -k "$tmp/$zip" "$tmp/stage"
  new="$tmp/stage/$APP_NAME"
  [ -d "$new" ] || die "the zip has no $APP_NAME"
  [ "$(plist "$new" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "the zip isn't Yggdrasil"
  [ "$(plist "$new" CFBundleShortVersionString)" = "$version" ] || die "the app in the zip isn't $version"
  codesign --verify --deep "$new" || die "the downloaded app's signature is broken"

  rm -rf "$app.new" "$app.old"
  ditto "$new" "$app.new"
  # It may have been opened while downloading.
  if [ -e "$app" ]; then
    ! running "$app" || die "Yggdrasil was opened meanwhile. Quit it and run this again."
    mv "$app" "$app.old"
  fi
  mv "$app.new" "$app" || die "couldn't move the app into place"
  rm -rf "$app.old"

  echo "Yggdrasil $version installed in $app"
  if [ "${YGG_NO_OPEN:-}" != 1 ]; then open "$app"; fi
}

# A running AppImage executes from its FUSE mount, so its path isn't in `ps`;
# every process it starts carries APPIMAGE in its environment.
linux_running() {
  for env_file in /proc/[0-9]*/environ; do
    if tr '\0' '\n' 2>/dev/null <"$env_file" | grep -qxF "APPIMAGE=$1"; then return 0; fi
  done
  return 1
}

install_linux() {
  [ "$(uname -m)" = x86_64 ] || die "only x86_64 Linux is supported"
  for tool in curl sha512sum base64 od; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required"
  done

  feed="${YGG_FEED:-$DEFAULT_FEED}"
  dir="$HOME/.local/share/yggdrasil"
  appimage="$dir/Yggdrasil.AppImage"
  apps="$HOME/.local/share/applications"
  bin="$HOME/.local/bin"
  ! linux_running "$appimage" || die "Yggdrasil is open. Quit it and run this again."

  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP

  yml=$(curl -fsSL "$feed/latest-linux.yml") || die "couldn't read the latest release"
  version=$(printf '%s\n' "$yml" | awk '$1 == "version:" { print $2; exit }')
  file=$(printf '%s\n' "$yml" | awk '$1 == "-" && $2 == "url:" && $3 ~ /\.AppImage$/ { print $3; exit }')
  sha=$(printf '%s\n' "$yml" | awk -v file="$file" '$1 == "-" && $2 == "url:" { on = ($3 == file) } on && $1 == "sha512:" { print $2; exit }')
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "unreadable version in latest-linux.yml"
  printf '%s' "$file" | grep -Eq '^[A-Za-z0-9._-]+\.AppImage$' || die "latest-linux.yml has no AppImage"
  [ -n "$sha" ] || die "latest-linux.yml has no hash for $file"

  mkdir -p "$dir" "$apps" "$bin"
  # Downloaded next to its destination, so the final rename is atomic.
  part="$appimage.part"
  echo "Downloading Yggdrasil $version..."
  curl -fL --progress-bar -o "$part" "$feed/$file" || die "download failed"
  want=$(printf '%s' "$sha" | base64 -d | od -An -v -tx1 | tr -d ' \n')
  got=$(sha512sum "$part" | cut -d' ' -f1)
  [ "$got" = "$want" ] || die "hash mismatch; nothing was installed"
  chmod +x "$part"
  ! linux_running "$appimage" || die "Yggdrasil was opened meanwhile. Quit it and run this again."
  mv -f "$part" "$appimage"
  ln -sfn "$appimage" "$bin/yggdrasil"

  # The menu entry also registers yggdrasil:// links. A missing icon is not worth failing for.
  curl -fsSL -o "$dir/icon.png" \
    "https://raw.githubusercontent.com/mauriciorossdev/yggdrasilOS/main/packages/app-desktop/resources/icon.png" || true
  cat >"$apps/yggdrasil-desktop.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Yggdrasil
Exec="$appimage" %U
Icon=$dir/icon.png
Categories=Development;
MimeType=x-scheme-handler/yggdrasil;
Terminal=false
EOF
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$apps" >/dev/null 2>&1 || true; fi

  echo "Yggdrasil $version installed in $appimage"
  echo "Open it from your applications menu, or run: $bin/yggdrasil"
  # AppImages need FUSE 2, which recent distributions no longer install.
  if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
    echo
    echo "To run it you also need FUSE 2:"
    echo "  Ubuntu 24.04 or newer:  sudo apt install libfuse2t64"
    echo "  Older Ubuntu, Debian:   sudo apt install libfuse2"
  fi
}

# Everything runs from main(), called on the last line, so a download cut short
# by the pipe runs nothing.
main() {
  case "$(uname -s)" in
    Darwin) install_mac ;;
    Linux) install_linux ;;
    *) die "unsupported system. On Windows use scripts/install.ps1" ;;
  esac
}

main "$@"
