#!/usr/bin/env bash
# Publish a signed Forumer APK to Forumer's own F-Droid repository.
#
#   bash fdroid/publish.sh android/Forumer-0.17.0-android-arm64.apk [~/bristin-catalog]
#
# The repository is built in a private working folder (default
# ~/forumer-fdroid, or $FORUMER_FDROID_DIR) that holds the repo's signing key,
# then its public part is copied into bristin-catalog/fdroid/, which GitHub
# Pages serves at https://apps.bristinborah.com/fdroid/repo. Commit and push
# bristin-catalog yourself after checking the diff.
#
# Needs fdroidserver (brew install fdroidserver, or pipx install fdroidserver)
# and the Android SDK that android/build-apk.sh installs.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
apk="${1:?usage: fdroid/publish.sh <signed apk> [path to bristin-catalog]}"
catalog="${2:-$HOME/bristin-catalog}"
work="${FORUMER_FDROID_DIR:-$HOME/forumer-fdroid}"
app_id="com.bristinborah.forumer"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"

command -v fdroid >/dev/null || { echo "fdroid not found: brew install fdroidserver (or pipx install fdroidserver)" >&2; exit 1; }
[[ -f "$apk" ]] || { echo "no APK at $apk" >&2; exit 1; }
[[ -d "$catalog/.git" ]] || { echo "bristin-catalog checkout not found at $catalog" >&2; exit 1; }
apk="$(cd "$(dirname "$apk")" && pwd)/$(basename "$apk")"

mkdir -p "$work"
chmod 700 "$work"
cd "$work"

# First run: the repo's settings, and its signing key (made by fdroid init).
if [[ ! -f config.yml ]]; then
  cp "$here/config.example.yml" config.yml
  chmod 600 config.yml
  fdroid init --android-home "$ANDROID_HOME"
  echo
  echo "Made the repo's signing key in $work. Back up that folder somewhere safe:"
  echo "without the key, updates to this repo can't be signed and users must re-add it."
  echo
fi

# The app's listing comes from its own fastlane metadata, so the source repo
# and the F-Droid listing never drift apart.
mkdir -p repo/icons metadata config
# A repo of its own declares the categories its apps use.
printf 'Internet:\n  name: Internet\n' > config/categories.yml
cp "$root/fastlane/metadata/android/en-US/images/icon.png" repo/icons/icon.png
cp "$here/metadata/$app_id.yml" "metadata/$app_id.yml"
rm -rf "metadata/$app_id"
mkdir -p "metadata/$app_id"
cp -R "$root/fastlane/metadata/android/en-US" "metadata/$app_id/en-US"

cp "$apk" repo/
fdroid update --android-home "$ANDROID_HOME" --pretty
fdroid lint "$app_id" || true

# Only the public part goes to the website: repo/ and archive/, never
# config.yml or the keystore.
mkdir -p "$catalog/fdroid"
rsync -a --delete repo/ "$catalog/fdroid/repo/"
if [[ -d archive ]]; then rsync -a --delete archive/ "$catalog/fdroid/archive/"; fi

fingerprint="$(keytool -printcert -jarfile repo/entry.jar 2>/dev/null | sed -n 's/.*SHA256: *//p' | head -1 | tr -d ':' | tr 'A-F' 'a-f')"
echo
echo "Repo updated in $catalog/fdroid. Check it, then commit and push bristin-catalog."
echo
echo "Add-repo link (put it in the README):"
echo "  fdroidrepos://apps.bristinborah.com/fdroid/repo?fingerprint=$fingerprint"
echo "Repo URL:         https://apps.bristinborah.com/fdroid/repo"
echo "Repo fingerprint: $fingerprint"
