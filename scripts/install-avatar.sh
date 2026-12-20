#!/bin/sh
# Installs the latest Yggdrasil Avatar release on macOS (Apple silicon or Intel)
# or Linux (x86_64):
#
#   curl -LsSf https://yggdrasil-os.dev/install-avatar.sh | sh
#
# Windows: scripts/install-avatar.ps1. Run it again to update. The app isn't code signed, so running this means
# trusting this repository's releases. The sha256 check catches a broken or
# incomplete download, not a tampered release. The desktop app: scripts/install.sh.
#
# Avatar releases are never marked "latest" (that is the desktop app's), so this
# asks the releases list for the newest app-avatar-v* one. GitHub gives each
# file's sha256 there.
#
# Overrides:
#   YGG_RELEASES   the releases list (default the GitHub API)
#   YGG_DOWNLOADS  where release files are (default the GitHub releases page)
#   YGG_APP        macOS: where to install (default /Applications/yggdrasil-avatar.app,
#                  or ~/Applications when /Applications isn't writable)
#   YGG_DIR        Linux: where to put the AppImage (default ~/.local/share/yggdrasil-avatar)
#   YGG_NO_OPEN    1 = macOS: don't open the app afterwards
#   GITHUB_TOKEN   sent to the GitHub API if set. Without it GitHub allows 60
#                  requests an hour per address, which a shared network can use up.
set -eu

BUNDLE_ID="com.yggdrasil.avatar"
APP_NAME="yggdrasil-avatar.app"
BIN_NAME="yggdrasil-avatar"

die() { echo "Error: $*" >&2; exit 1; }

DEFAULT_RELEASES="https://api.github.com/repos/mauriciorossdev/yggdrasilOS/releases?per_page=100"
DEFAULT_DOWNLOADS="https://github.com/mauriciorossdev/yggdrasilOS/releases/download"

plist() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null; }

running() {
  ps -Awwo command= | awk -v bin="$1/Contents/MacOS/$BIN_NAME" \
    '$0 == bin || index($0, bin " ") == 1 { found = 1 } END { exit !found }'
}

# Gateways an earlier session left behind when it died: our binary, but with no
# parent and no window to quit.
orphaned_gateways() {
  ps -Awwo pid=,ppid=,command= | awk -v bin="$1/Contents/MacOS/$BIN_NAME" '
    { pid = $1; ppid = $2; sub(/^ *[0-9]+ +[0-9]+ +/, "") }
    ppid == 1 && index($0, bin " ") == 1 && /\/@yggdrasil\/cli\/dist\/index\.js gateway$/ { print pid }'
}

close_orphaned_gateways() {
  pids=$(orphaned_gateways "$1")
  [ -n "$pids" ] || return 0
  echo "Closing background processes left by a previous session..."
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ -n "$(orphaned_gateways "$1")" ] || return 0
    sleep 1
  done
  die "couldn't close them. Run: kill -9 $(orphaned_gateways "$1" | tr '\n' ' ')"
}

cleanup() {
  if [ -n "${tmp:-}" ]; then rm -rf "$tmp"; fi
  if [ -n "${app:-}" ]; then
    rm -rf "$app.new"
    # Interrupted between the two renames: put the previous app back.
    if [ -d "$app.old" ] && [ ! -d "$app" ]; then mv "$app.old" "$app"; fi
  fi
}

# The JSON is printed one key per line, release keys at four spaces and their
# files' at eight. Prints "<tag> <file> <sha256>" for the newest published
# app-avatar-v* release's file ending in $1.
find_release_file() {
  awk -v end="$1" '
    /^    "tag_name": / { tag = $2; gsub(/[",]/, "", tag); ok = (tag ~ /^app-avatar-v[0-9]+\.[0-9]+\.[0-9]+$/); next }
    /^    "(draft|prerelease)": true/ { ok = 0 }
    found { next }
    ok && /^        "name": / { name = $2; gsub(/[",]/, "", name) }
    ok && /^        "digest": "sha256:/ {
      sha = $2; gsub(/[",]/, "", sha); sub(/^sha256:/, "", sha)
      if (substr(name, length(name) - length(end) + 1) == end) { print tag, name, sha; found = 1 }
    }'
}

# Prints the releases list. GitHub allows few unauthenticated requests per
# address, so a token is sent when there is one.
read_releases() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" "$1" || die "couldn't read the releases"
  else
    curl -fsSL "$1" || die "couldn't read the releases (GitHub limits requests per address; try again later, or set GITHUB_TOKEN)"
  fi
}

install_mac() {
  # hw.optional.arm64 stays 1 in a terminal running under Rosetta; uname -m doesn't.
  # Intel Macs don't have it.
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=arm64; else arch=x64; fi

  releases="${YGG_RELEASES:-$DEFAULT_RELEASES}"
  downloads="${YGG_DOWNLOADS:-$DEFAULT_DOWNLOADS}"
  if [ -n "${YGG_APP:-}" ]; then
    app="$YGG_APP"
  elif [ -w /Applications ]; then
    app="/Applications/$APP_NAME"
  else
    app="$HOME/Applications/$APP_NAME"
  fi
  if [ -e "$app" ]; then
    [ "$(plist "$app" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "$app exists and isn't Yggdrasil Avatar"
    close_orphaned_gateways "$app"
    ! running "$app" || die "Yggdrasil Avatar is open. Quit it and run this again."
  fi
  mkdir -p "$(dirname "$app")"

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/yggdrasil-avatar-install.XXXXXX")
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP

  list=$(read_releases "$releases")
  found=$(printf '%s\n' "$list" | find_release_file "-$arch-mac.zip")
  [ -n "$found" ] || die "no Yggdrasil Avatar release has a build for this Mac ($arch)"
  # shellcheck disable=SC2086
  set -- $found
  tag=$1 zip=$2 sha=$3
  version="${tag#app-avatar-v}"
  printf '%s' "$zip" | grep -Eq '^[A-Za-z0-9._-]+-mac\.zip$' || die "unreadable file name in the release"
  printf '%s' "$sha" | grep -Eq '^[0-9a-f]{64}$' || die "unreadable hash in the release"

  echo "Downloading Yggdrasil Avatar $version..."
  curl -fL --progress-bar -o "$tmp/$zip" "$downloads/$tag/$zip" || die "download failed"
  [ "$(openssl dgst -sha256 "$tmp/$zip" | awk '{ print $NF }')" = "$sha" ] ||
    die "hash mismatch; nothing was installed"

  mkdir "$tmp/stage"
  # ditto, not unzip: it keeps the framework symlinks the app needs.
  ditto -x -k "$tmp/$zip" "$tmp/stage"
  new="$tmp/stage/$APP_NAME"
  [ -d "$new" ] || die "the zip has no $APP_NAME"
  [ "$(plist "$new" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "the zip isn't Yggdrasil Avatar"
  [ "$(plist "$new" CFBundleShortVersionString)" = "$version" ] || die "the app in the zip isn't $version"
  codesign --verify --deep "$new" || die "the downloaded app's signature is broken"

  rm -rf "$app.new" "$app.old"
  ditto "$new" "$app.new"
  # It may have been opened while downloading.
  if [ -e "$app" ]; then
    ! running "$app" || die "Yggdrasil Avatar was opened meanwhile. Quit it and run this again."
    mv "$app" "$app.old"
  fi
  mv "$app.new" "$app" || die "couldn't move the app into place"
  rm -rf "$app.old"

  echo "Yggdrasil Avatar $version installed in $app"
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
  for tool in curl sha256sum; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required"
  done

  releases="${YGG_RELEASES:-$DEFAULT_RELEASES}"
  downloads="${YGG_DOWNLOADS:-$DEFAULT_DOWNLOADS}"
  dir="${YGG_DIR:-$HOME/.local/share/yggdrasil-avatar}"
  appimage="$dir/Yggdrasil-Avatar.AppImage"
  apps="$HOME/.local/share/applications"
  bin="$HOME/.local/bin"
  ! linux_running "$appimage" || die "Yggdrasil Avatar is open. Quit it and run this again."

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/yggdrasil-avatar-install.XXXXXX")
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP

  list=$(read_releases "$releases")
  found=$(printf '%s\n' "$list" | find_release_file ".AppImage")
  [ -n "$found" ] || die "no Yggdrasil Avatar release has a Linux build"
  # shellcheck disable=SC2086
  set -- $found
  tag=$1 file=$2 sha=$3
  version="${tag#app-avatar-v}"
  printf '%s' "$file" | grep -Eq '^[A-Za-z0-9._-]+\.AppImage$' || die "unreadable file name in the release"
  printf '%s' "$sha" | grep -Eq '^[0-9a-f]{64}$' || die "unreadable hash in the release"

  mkdir -p "$dir" "$apps" "$bin"
  echo "Downloading Yggdrasil Avatar $version..."
  curl -fL --progress-bar -o "$tmp/$file" "$downloads/$tag/$file" || die "download failed"
  [ "$(sha256sum "$tmp/$file" | cut -d' ' -f1)" = "$sha" ] || die "hash mismatch; nothing was installed"
  chmod +x "$tmp/$file"
  ! linux_running "$appimage" || die "Yggdrasil Avatar was opened meanwhile. Quit it and run this again."
  # Copied next to its destination, so the final rename is atomic.
  cp "$tmp/$file" "$appimage.part"
  mv -f "$appimage.part" "$appimage"
  ln -sfn "$appimage" "$bin/yggdrasil-avatar"

  # A missing icon is not worth failing for.
  curl -fsSL -o "$dir/icon.png" \
    "https://raw.githubusercontent.com/mauriciorossdev/yggdrasilOS/main/packages/app-avatar/resources/icon.png" || true
  cat >"$apps/yggdrasil-avatar.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Yggdrasil Avatar
Exec="$appimage" %U
Icon=$dir/icon.png
Categories=Utility;
Terminal=false
EOF
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$apps" >/dev/null 2>&1 || true; fi

  echo "Yggdrasil Avatar $version installed in $appimage"
  echo "Open it from your applications menu, or run: $bin/yggdrasil-avatar"
  # AppImages need FUSE 2, which recent distributions no longer install.
  if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
    echo
    echo "To run it you also need FUSE 2:"
    echo "  Ubuntu 24.04 or newer:  sudo apt install libfuse2t64"
    echo "  Older Ubuntu, Debian:   sudo apt install libfuse2"
  fi
  echo
  echo "It needs Google Chrome for browser control, and the Yggdrasil desktop app"
  echo "to open projects by voice. Linux often has no system voices: pick a cloud"
  echo "voice in Settings > Voice."
}

# Everything runs from main(), called on the last line, so a download cut short
# by the pipe runs nothing.
main() {
  case "$(uname -s)" in
    Darwin) install_mac ;;
    Linux) install_linux ;;
    *) die "unsupported system. On Windows use scripts/install-avatar.ps1" ;;
  esac
}

main "$@"
