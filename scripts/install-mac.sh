#!/bin/sh
# Installs the latest Yggdrasil release on macOS (Apple silicon):
#
#   curl -LsSf https://raw.githubusercontent.com/mauriciorossdev/yggdrasilOS/main/scripts/install-mac.sh | sh
#
# The app isn't signed with an Apple Developer ID yet. Files downloaded by curl
# carry no quarantine flag, so macOS doesn't run its Gatekeeper check on them:
# running this means trusting this repository's releases. The sha512 check
# catches a broken or incomplete download, not a tampered release.
#
# Overrides:
#   YGG_APP      where to install (default /Applications/yggdrasil-desktop.app,
#                or ~/Applications when /Applications isn't writable)
#   YGG_FEED     release files    (default the latest GitHub release)
#   YGG_NO_OPEN  1 = don't open the app afterwards
set -eu

BUNDLE_ID="com.yggdrasil.desktop"
APP_NAME="yggdrasil-desktop.app"

die() { echo "Error: $*" >&2; exit 1; }

plist() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist" 2>/dev/null; }

running() {
  ps -Awwo command= | awk -v bin="$1/Contents/MacOS/yggdrasil-desktop" \
    '$0 == bin || index($0, bin " ") == 1 { found = 1 } END { exit !found }'
}

cleanup() {
  if [ -n "${tmp:-}" ]; then rm -rf "$tmp"; fi
  if [ -n "${app:-}" ]; then
    rm -rf "$app.new"
    # Interrupted between the two renames: put the previous app back.
    if [ -d "$app.old" ] && [ ! -d "$app" ]; then mv "$app.old" "$app"; fi
  fi
}

# Everything runs from main(), called on the last line, so a download cut short
# by the pipe runs nothing.
main() {
  [ "$(uname -s)" = Darwin ] || die "this installer is for macOS only"
  # hw.optional.arm64 stays 1 in a terminal running under Rosetta; uname -m doesn't.
  [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] || die "only Apple silicon Macs are supported"

  feed="${YGG_FEED:-https://github.com/mauriciorossdev/yggdrasilOS/releases/latest/download}"
  if [ -n "${YGG_APP:-}" ]; then
    app="$YGG_APP"
  elif [ -w /Applications ]; then
    app="/Applications/$APP_NAME"
  else
    app="$HOME/Applications/$APP_NAME"
  fi
  if [ -e "$app" ]; then
    [ "$(plist "$app" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "$app exists and isn't Yggdrasil"
    ! running "$app" || die "Yggdrasil is open. Quit it and run this again."
  fi
  mkdir -p "$(dirname "$app")"

  tmp=$(mktemp -d "${TMPDIR:-/tmp}/yggdrasil-install.XXXXXX")
  trap cleanup EXIT
  trap 'exit 1' INT TERM HUP

  yml=$(curl -fsSL "$feed/latest-mac.yml") || die "couldn't read the latest release"
  version=$(printf '%s\n' "$yml" | awk '$1 == "version:" { print $2; exit }')
  zip=$(printf '%s\n' "$yml" | awk '$1 == "-" && $2 == "url:" && $3 ~ /-mac\.zip$/ { print $3; exit }')
  sha=$(printf '%s\n' "$yml" | awk -v zip="$zip" '$1 == "-" && $2 == "url:" { on = ($3 == zip) } on && $1 == "sha512:" { print $2; exit }')
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || die "unreadable version in latest-mac.yml"
  printf '%s' "$zip" | grep -Eq '^[A-Za-z0-9._-]+-mac\.zip$' || die "latest-mac.yml has no macOS zip"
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

main "$@"
