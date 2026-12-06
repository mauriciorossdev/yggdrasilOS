#!/usr/bin/env bash
# Publishes the Android `full` build as a GitHub release, refusing anything that would ship wrong.
#
#   mobile/app/tool/release_android.sh [--dry-run] [--yes] [--notes-file FILE]
#
# It builds the signed APK, checks it, and creates the release `app-android-v<version>` on the public repo
# (the version comes from pubspec.yaml) WITHOUT marking it "Latest": the desktop releases own that label
# (install.sh and the desktop updater read it).
#
# It stops, before building or publishing, when:
#   - android/key-full.properties is missing (the build would fall back to the debug key),
#   - the working tree has uncommitted changes in what goes into the APK,
#   - what is committed here differs from what the public repo has on main (the APK must be built from
#     the code people can read), which usually means the sync PR is not merged yet,
#   - the release tag already exists.
# And after building, when the APK is signed with anything but the expected certificate, or its package or
# version are not what pubspec.yaml says, or when it carries Firebase (public builds have no push).
#
# Environment:
#   RELEASE_REPO          public repo (default mauriciorossdev/yggdrasilOS)
#   EXPECTED_CERT_SHA256  signing certificate SHA-256 (default: the release key's; change it only if the key is
#                         ever rotated, which also breaks in-place updates)
#   GH_TOKEN              token for gh; set it if your gh is logged in to more than one account
# Needs: flutter, gh, python3, and the Android SDK build-tools (apksigner, aapt2).

set -euo pipefail

REPO="${RELEASE_REPO:-mauriciorossdev/yggdrasilOS}"
EXPECTED_CERT="${EXPECTED_CERT_SHA256:-5b962fe41d73d7ad6652a853030cfe3b707e73e2d4f88c43344e66aab57965b5}"
PACKAGE="com.mauriciorossdev.yggdrasil"

DRY=0; YES=0; NOTES_FILE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --yes) YES=1 ;;
    --notes-file) shift; NOTES_FILE="${1:?--notes-file needs a path}" ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

die() { echo "ERROR: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

APP="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(git -C "$APP" rev-parse --show-toplevel)"
REL="${APP#"$ROOT"/}" # mobile/app

for t in flutter gh python3 git; do command -v "$t" >/dev/null || die "$t not found"; done

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -z "$SDK" ] && for d in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do [ -d "$d" ] && SDK="$d" && break; done
[ -n "$SDK" ] || die "Android SDK not found (set ANDROID_HOME)"
tool() { ls "$SDK"/build-tools/*/"$1" 2>/dev/null | sort -V | tail -1; }
APKSIGNER="$(tool apksigner)"; AAPT2="$(tool aapt2)"
[ -n "$APKSIGNER" ] && [ -n "$AAPT2" ] || die "apksigner/aapt2 not found under $SDK/build-tools"

# ---- version -> tag
LINE="$(grep -E '^version:' "$APP/pubspec.yaml" | head -1 | awk '{print $2}')"
VERSION="${LINE%%+*}"; CODE="${LINE##*+}"
[ -n "$VERSION" ] && [ "$CODE" != "$LINE" ] || die "pubspec.yaml version is not name+code: '$LINE'"
TAG="app-android-v$VERSION"
echo "Android $VERSION (versionCode $CODE), tag $TAG, repo $REPO"

# ---- the release key must be there
step "Checks"
[ -f "$APP/android/key-full.properties" ] || die "android/key-full.properties is missing: the build would be signed with the debug key"

# ---- tag must be free
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  if [ "$DRY" = 1 ]; then echo "note: $TAG already exists (a real run would stop here)"; else die "release $TAG already exists"; fi
fi

# ---- what goes into the APK must be committed...
DIRTY="$(git -C "$ROOT" status --porcelain -- "$REL/lib" "$REL/android" "$REL/assets" "$REL/pubspec.yaml" "$REL/pubspec.lock" ':!*key-*.properties' ':!*.jks' | grep -v '^??.*key-' || true)"
[ -z "$DIRTY" ] || { echo "$DIRTY" >&2; die "uncommitted changes in what goes into the APK"; }

# ---- ...and be exactly what the public repo has on main
python3 - "$ROOT" "$REL" "$REPO" <<'PY' || die "committed code differs from $REPO main: is the sync PR merged?"
import json, subprocess, sys
root, rel, repo = sys.argv[1:4]
local = {}
for line in subprocess.check_output(["git", "-C", root, "ls-tree", "-r", "HEAD", rel], text=True).splitlines():
    meta, path = line.split("\t", 1)
    local[path] = meta.split()[2]
tree = json.loads(subprocess.check_output(["gh", "api", f"repos/{repo}/git/trees/main?recursive=1"], text=True))
if tree.get("truncated"):
    sys.exit("public tree listing was truncated")
public = {e["path"]: e["sha"] for e in tree["tree"] if e["type"] == "blob" and e["path"].startswith(rel + "/")}
diff = sorted(p for p in set(local) | set(public) if local.get(p) != public.get(p))
if diff:
    print("differs from public main (%d files), first ones:" % len(diff), file=sys.stderr)
    for p in diff[:8]: print("  " + p, file=sys.stderr)
    sys.exit(1)
print("committed code matches %s main (%d files)" % (repo, len(local)))
PY

# ---- build
step "Building the signed APK"
(cd "$APP" && flutter build apk --flavor full --release)
BUILT="$APP/build/app/outputs/flutter-apk/app-full-release.apk"
[ -f "$BUILT" ] || die "build produced no APK"

# ---- verify what we are about to ship
step "Verifying the APK"
CERTS="$("$APKSIGNER" verify --print-certs "$BUILT")"
echo "$CERTS" | grep -E 'DN|SHA-256'
echo "$CERTS" | grep -q 'Android Debug' && die "signed with the DEBUG key"
echo "$CERTS" | grep -qi "SHA-256 digest: $EXPECTED_CERT" || die "signing certificate is not the expected one ($EXPECTED_CERT)"
BADGE="$("$AAPT2" dump badging "$BUILT" | grep '^package:')"
echo "$BADGE" | grep -q "name='$PACKAGE'" || die "package is not $PACKAGE: $BADGE"
echo "$BADGE" | grep -q "versionName='$VERSION'" || die "versionName is not $VERSION: $BADGE"
echo "$BADGE" | grep -q "versionCode='$CODE'" || die "versionCode is not $CODE: $BADGE"
# A google-services.json left in the tree builds push with a private Firebase project into the APK.
# Counted, not `grep -q`: with pipefail an early exit would fail the pipe and let the APK through.
RESOURCES="$("$AAPT2" dump resources "$BUILT")" || die "cannot read the APK's resources"
[ "$(printf '%s\n' "$RESOURCES" | grep -c 'string/google_app_id' || true)" = 0 ] ||
  die "the APK carries Firebase: remove google-services.json from android/app and build again"

OUT="$(mktemp -d)"
ASSET="yggdrasil-android-$VERSION.apk"
cp "$BUILT" "$OUT/$ASSET"
SHA="$(shasum -a 256 "$OUT/$ASSET" | awk '{print $1}')"
SIZE="$(wc -c < "$OUT/$ASSET" | tr -d ' ')"
echo "$ASSET  $SIZE bytes  sha256 $SHA"

# ---- release notes
NOTES="$OUT/notes.md"
{
  echo "Yggdrasil Android app $VERSION (the \`full\` flavor: every permission, for sideloading). Installs over the previous version and keeps your data."
  echo
  if [ -n "$NOTES_FILE" ]; then
    [ -f "$NOTES_FILE" ] || die "notes file not found: $NOTES_FILE"
    echo "**What's new**"; cat "$NOTES_FILE"; echo
  fi
  cat <<TXT
**Install:** download \`$ASSET\` and open it. Android asks you to allow installing apps from this source; Play Protect may warn because the app is not from Google Play.

**Verify the download**
- SHA-256: \`$SHA\`
- Signing certificate SHA-256: \`$EXPECTED_CERT\` (\`apksigner verify --print-certs $ASSET\`). It is the same in every release; a different one means it is not an official build.

Package \`$PACKAGE\`, version $VERSION (versionCode $CODE). Source: \`mobile/app\`, built with \`flutter build apk --flavor full --release\`. Privacy: https://yggdrasil-os.dev/privacy
TXT
} > "$NOTES"

if [ "$DRY" = 1 ]; then
  step "Dry run: nothing published"
  echo "APK:   $OUT/$ASSET"
  echo "Notes: $NOTES"
  exit 0
fi

step "About to publish"
echo "  $REPO  tag $TAG  (not marked Latest)  $ASSET  sha256 $SHA"
if [ "$YES" != 1 ]; then
  printf "Publish? [y/N] "; read -r ANSWER
  [ "$ANSWER" = "y" ] || [ "$ANSWER" = "Y" ] || die "cancelled"
fi

gh release create "$TAG" "$OUT/$ASSET" --repo "$REPO" --target main \
  --title "Yggdrasil Android $VERSION" --notes-file "$NOTES" --latest=false

# ---- check what GitHub holds
step "Checking the published release"
DIGEST="$(gh release view "$TAG" --repo "$REPO" --json assets -q ".assets[] | select(.name==\"$ASSET\") | .digest")"
[ "$DIGEST" = "sha256:$SHA" ] || die "GitHub's digest ($DIGEST) differs from the local sha256 ($SHA)"
LATEST="$(gh api "repos/$REPO/releases/latest" -q .tag_name)"
case "$LATEST" in app-android-*) die "the Android release became Latest ($LATEST): fix it, desktop installs depend on that label" ;; esac
echo "ok: digest matches, Latest is still $LATEST"
echo "https://github.com/$REPO/releases/tag/$TAG"
