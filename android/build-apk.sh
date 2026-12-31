#!/usr/bin/env bash
# Build NEPSE Stock Android APK without Gradle/network: aapt2 + javac + d8.
# Created by Ravi Yadav (github.com/08raviyadav). MIT — see ../LICENSE.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
WEB="$(cd "$ROOT/.." && pwd)"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/workspace/android-tooling/sdk}}"
JAVA_HOME="${JAVA_HOME:-$HOME/workspace/android-tooling/jdk21}"
export PATH="$JAVA_HOME/bin:$PATH"
BUILD_TOOLS="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)"
ANDROID_JAR="$PLATFORM/android.jar"
OUT="$ROOT/build"
# Signing key MUST persist across builds and stay OUT of git: Android only
# updates an installed app (keeping watchlist/portfolio data) when the
# package name + signing certificate match. Back this file up privately.
KEYSTORE="${NEPSE_STOCK_KEYSTORE:-$HOME/workspace/.nepse-stock-signing/nepse-stock.keystore}"
KS_PASS="${NEPSE_STOCK_KS_PASS:-android}"
KEY_PASS="${NEPSE_STOCK_KEY_PASS:-$KS_PASS}"
export KS_PASS KEY_PASS
mkdir -p "$(dirname "$KEYSTORE")"
if [ ! -f "$WEB/icons/icon-192.png" ]; then python3 "$WEB/tools/make-icons.py"; fi
rm -rf "$OUT"; mkdir -p "$OUT/assets/icons" "$OUT/classes" "$OUT/gen" "$OUT/dex"
cp "$WEB/index.html" "$WEB/styles.css" "$WEB/app.js" "$WEB/manifest.webmanifest" "$OUT/assets/"
cp "$WEB/icons/icon-192.png" "$WEB/icons/icon-512.png" "$OUT/assets/icons/"
"$BUILD_TOOLS/aapt2" compile --dir "$ROOT/app/src/main/res" -o "$OUT/res.zip"
"$BUILD_TOOLS/aapt2" link -o "$OUT/unsigned.apk" -I "$ANDROID_JAR" \
  --manifest "$ROOT/app/src/main/AndroidManifest.xml" -A "$OUT/assets" \
  --java "$OUT/gen" "$OUT/res.zip"
find "$ROOT/app/src/main/java" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
"$JAVA_HOME/bin/javac" -source 17 -target 17 -classpath "$ANDROID_JAR" \
  -d "$OUT/classes" @"$OUT/sources.txt"
"$BUILD_TOOLS/d8" --lib "$ANDROID_JAR" --min-api 26 --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')
(cd "$OUT/dex" && zip -q "$OUT/unsigned.apk" classes*.dex)
"$BUILD_TOOLS/zipalign" -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
if [ ! -f "$KEYSTORE" ]; then
  "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$KEYSTORE" -storepass:env KS_PASS \
    -keypass:env KEY_PASS -alias nepse-stock -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=Ravi Yadav,O=NEPSE Stock,C=NP" >/dev/null
  chmod 600 "$KEYSTORE"
  echo "Generated new signing keystore at $KEYSTORE — back it up privately, never commit it."
fi
VERSION="$(grep -o 'android:versionName="[^"]*"' "$ROOT/app/src/main/AndroidManifest.xml" | head -1 | cut -d'"' -f2)"
APK="$ROOT/NepseStock-$VERSION.apk"
"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass "env:KS_PASS" \
  --key-pass "env:KEY_PASS" --out "$APK" "$OUT/aligned.apk"
"$BUILD_TOOLS/apksigner" verify --verbose "$APK"
echo "APK: $APK"
