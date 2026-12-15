#!/bin/bash
# Updates the installed macOS app to the latest release: downloads the zip,
# checks its sha512 against latest-mac.yml, and replaces the whole app.
# It never closes a running app without asking: "restart now" or "when I quit",
# and never forces it: an app that stays open is updated when the user closes it.
# Only needed while the app isn't code-signed (see docs in the release notes).
#
#   scripts/update-mac.sh
#
# Overrides (for testing):
#   YGG_APP      app to update   (default /Applications/yggdrasil-desktop.app)
#   YGG_FEED     release files   (default the latest GitHub release)
#   YGG_CACHE    work folder     (default ~/Library/Caches/yggdrasil-update)
#   YGG_CHOICE   now|later|cancel, instead of showing the dialog
#   YGG_NO_OPEN  1 = don't open the app after updating
set -euo pipefail

APP="${YGG_APP:-/Applications/yggdrasil-desktop.app}"
FEED="${YGG_FEED:-https://github.com/mauriciorossdev/yggdrasilOS/releases/latest/download}"
CACHE="${YGG_CACHE:-$HOME/Library/Caches/yggdrasil-update}"
BUNDLE_ID="com.yggdrasil.desktop"
BIN="$APP/Contents/MacOS/yggdrasil-desktop"
STAGE="$CACHE/stage"
LOG="$CACHE/update.log"
PIDFILE="$CACHE/waiting.pid"

die() { echo "Error: $*" >&2; exit 1; }

plist() { plutil -extract "$2" raw -o - "$1/Contents/Info.plist"; }

# The app's main process(es): our executable, not spawned by itself.
app_pids() {
  ps -Awwo pid=,ppid=,command= | awk -v bin="$BIN" '
    { pid=$1; ppid=$2; sub(/^ *[0-9]+ +[0-9]+ +/, "")
      if ($0 == bin || index($0, bin " ") == 1) { mine[pid]=ppid } }
    END { for (p in mine) if (!(mine[p] in mine)) print p }'
}

# Gateways an earlier version left behind when it died: nothing to quit, and
# waiting for them would never end.
close_orphaned_gateways() {
  local pid
  for pid in $(ps -Awwo pid=,ppid=,command= | awk -v bin="$BIN" '
    { pid=$1; ppid=$2; sub(/^ *[0-9]+ +[0-9]+ +/, "") }
    ppid == 1 && index($0, bin " ") == 1 && /\/@yggdrasil\/cli\/dist\/index\.js gateway$/ { print pid }'); do
    kill -TERM "$pid" 2>/dev/null || true
  done
}

notify() {
  [ -n "${YGG_CHOICE:-}" ] && return 0
  osascript -e 'on run argv' -e 'display notification (item 1 of argv) with title "Yggdrasil"' -e 'end run' "$1" >/dev/null 2>&1 || true
}

ask() {
  if [ -n "${YGG_CHOICE:-}" ]; then echo "$YGG_CHOICE"; return; fi
  local text="La versión $1 está lista para instalar y Yggdrasil se reiniciará.

Al cerrarse se detienen sus terminales y agentes. Guarda antes tu trabajo en archivos de código, flujos y workflows.

«Al cerrar la app» no la toca: instala cuando la cierres tú."
  local button
  button=$(osascript -e 'on run argv' \
    -e 'button returned of (display dialog (item 1 of argv) with title "Actualizar Yggdrasil" buttons {"Cancelar", "Al cerrar la app", "Reiniciar ahora"} default button "Al cerrar la app" with icon caution)' \
    -e 'end run' "$text" 2>/dev/null) || { echo cancel; return; }
  case "$button" in
    "Reiniciar ahora") echo now ;;
    "Al cerrar la app") echo later ;;
    *) echo cancel ;;
  esac
}

# Moves the staged copy next to $APP (a rename on the same volume, so it's instant).
prepare() {
  rm -rf "$APP.new" "$APP.old"
  mv "$1" "$APP.new" 2>/dev/null || ditto "$1" "$APP.new"
}

# Puts the prepared copy in place, keeping the old one until the new one is there.
swap() {
  local old="$APP.old"
  mv "$APP" "$old"
  if ! mv "$APP.new" "$APP"; then
    mv "$old" "$APP"
    die "no se pudo reemplazar la app; sigue la versión anterior"
  fi
  rm -rf "$old" "$STAGE"
  rm -f "$CACHE"/*-mac.zip
}

# Second half, run detached so it survives the app closing (even when this
# script was started from one of the app's own terminals).
if [ "${1:-}" = "--apply" ]; then
  mode="$2"; new="$3"; version="$4"
  echo $$ > "$PIDFILE"
  trap 'rm -f "$PIDFILE"' EXIT
  # Copy first: once the app is closed, only renames are left, so reopening it can't race them.
  prepare "$new"
  if [ "$mode" = now ]; then
    # SIGTERM runs the app's normal quit. Never SIGKILL: if it doesn't close, give up.
    for pid in $(app_pids); do kill -TERM "$pid" 2>/dev/null || true; done
    for _ in $(seq 60); do [ -z "$(app_pids)" ] && break; sleep 1; done
    if [ -n "$(app_pids)" ]; then
      # The app is probably asking about unsaved changes: leave it to the user, and don't reopen it later.
      mode=later
      notify "Yggdrasil sigue abierto. La $version se instalará cuando lo cierres."
      echo "La app no se cerró en 60 s; se instalará cuando se cierre."
    fi
  fi
  while [ -n "$(app_pids)" ]; do close_orphaned_gateways; sleep 1; done
  swap
  echo "Instalada la versión $version"
  notify "Yggdrasil $version instalada."
  if [ "$mode" = now ] && [ "${YGG_NO_OPEN:-}" != 1 ]; then open "$APP"; fi
  exit 0
fi

[ "$(uname -s)" = Darwin ] || die "solo para macOS"
# hw.optional.arm64 sigue en 1 en una terminal bajo Rosetta; uname -m no. Los Mac con Intel no lo tienen.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=arm64; else arch=x64; fi
[ -d "$APP" ] || die "no está $APP"
[ "$(plist "$APP" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "$APP no es Yggdrasil"
[ -w "$(dirname "$APP")" ] || die "sin permiso de escritura en $(dirname "$APP")"
mkdir -p "$CACHE"
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  die "ya hay una actualización esperando a que cierres la app (proceso $(cat "$PIDFILE"))"
fi

yml=$(curl -fsSL "$FEED/latest-mac.yml") || die "no se pudo consultar la última versión"
version=$(printf '%s\n' "$yml" | awk '$1 == "version:" { print $2; exit }')
zip=$(printf '%s\n' "$yml" | awk -v end="-$arch-mac.zip" '$1 == "-" && $2 == "url:" && substr($3, length($3) - length(end) + 1) == end { print $3; exit }')
sha=$(printf '%s\n' "$yml" | awk -v zip="$zip" '$1 == "-" && $2 == "url:" { on = ($3 == zip) } on && $1 == "sha512:" { print $2; exit }')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "versión ilegible en latest-mac.yml"
[ -n "$zip" ] || die "la versión $version no tiene build para este Mac ($arch)"
[[ "$zip" =~ ^[A-Za-z0-9._-]+-mac\.zip$ ]] && [ -n "$sha" ] || die "latest-mac.yml no trae el zip y su hash"

current=$(plist "$APP" CFBundleShortVersionString)
if [ "$current" = "$version" ] || [ "$(printf '%s\n%s\n' "$current" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | tail -1)" = "$current" ]; then
  echo "Ya tienes la última versión ($current)."
  exit 0
fi
echo "Instalada: $current — disponible: $version"

hash_of() { openssl dgst -sha512 -binary "$1" | base64 | tr -d '\n'; }
file="$CACHE/$zip"
if [ ! -f "$file" ] || [ "$(hash_of "$file")" != "$sha" ]; then
  find "$CACHE" -maxdepth 1 -name '*-mac.zip' -delete
  echo "Descargando $zip..."
  curl -fL --progress-bar -o "$file.part" "$FEED/$zip" || die "falló la descarga"
  [ "$(hash_of "$file.part")" = "$sha" ] || { rm -f "$file.part"; die "el hash no coincide; no se instaló nada"; }
  mv "$file.part" "$file"
fi
echo "Hash correcto."

rm -rf "$STAGE"
mkdir -p "$STAGE"
# ditto, not unzip: it keeps the framework symlinks the app needs.
ditto -x -k "$file" "$STAGE"
new=$(find "$STAGE" -maxdepth 1 -name '*.app' -type d | head -1)
[ -n "$new" ] || die "el zip no trae una app"
[ "$(plist "$new" CFBundleIdentifier)" = "$BUNDLE_ID" ] || die "el zip no trae Yggdrasil"
[ "$(plist "$new" CFBundleShortVersionString)" = "$version" ] || die "la app del zip no es la $version"
codesign --verify --deep "$new" || die "la firma de la app descargada está rota"

if [ -z "$(app_pids)" ]; then
  prepare "$new"
  swap
  echo "Instalada la versión $version."
  exit 0
fi

mode=$(ask "$version")
case "$mode" in
  now | later) ;;
  *) echo "Cancelado. La descarga queda guardada para la próxima vez."; exit 0 ;;
esac

runner="$CACHE/apply.sh"
cp "$0" "$runner"
# Own session: closing the app (and its terminals) doesn't take this down.
YGG_APP="$APP" YGG_CACHE="$CACHE" perl -MPOSIX -e 'exit 0 if fork; POSIX::setsid(); exec @ARGV' \
  /bin/bash "$runner" --apply "$mode" "$new" "$version" >"$LOG" 2>&1 </dev/null
if [ "$mode" = now ]; then
  echo "Cerrando Yggdrasil para instalar la $version. Registro: $LOG"
else
  echo "Se instalará la $version cuando cierres Yggdrasil. Registro: $LOG"
fi
