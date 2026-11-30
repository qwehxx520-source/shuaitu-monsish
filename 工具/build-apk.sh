#!/usr/bin/env bash
# 把 battle-ui/dist 打成 APK（WebView 壳，不含文档/Excel）
# 依赖：系统 aapt2/aapt、zipalign、apksigner；Android SDK 的 d8 与 android.jar
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-/root/android-sdk}"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
BUILD="${BUILD_DIR:-/root/apk-build}"
OUT="${1:-$BUILD/模拟器.apk}"

mkdir -p "$BUILD"/{src/com/stzb/sim,res/values,res/drawable,assets,gen,classes,dexout}
cp -r "$ROOT/battle-ui/dist/." "$BUILD/assets/"
rm -f "$BUILD/assets/sw.js"
cp "$ROOT/battle-ui/public/icons/icon-512.png" "$BUILD/res/drawable/icon.png"

# 源码模板（首次生成；之后沿用）
[ -f "$BUILD/AndroidManifest.xml" ] || cp "$ROOT/工具/apk/AndroidManifest.xml" "$BUILD/"
[ -f "$BUILD/src/com/stzb/sim/MainActivity.java" ] || cp "$ROOT/工具/apk/MainActivity.java" "$BUILD/src/com/stzb/sim/"
[ -f "$BUILD/res/values/strings.xml" ] || cp "$ROOT/工具/apk/strings.xml" "$BUILD/res/values/"

cd "$BUILD"
rm -f app-unsigned.apk app-withdex.apk app-aligned.apk "$OUT"
aapt2 compile --dir res -o compiled/res.zip
aapt2 link -o app-unsigned.apk -I "$JAR" --manifest AndroidManifest.xml -A assets \
  --java gen --min-sdk-version 24 --target-sdk-version 34 compiled/res.zip

rm -rf classes dexout && mkdir -p classes dexout
javac -source 8 -target 8 -bootclasspath "$JAR" -classpath "$JAR" -d classes \
  gen/com/stzb/sim/R.java src/com/stzb/sim/MainActivity.java 2>/dev/null
"$BT/d8" --release --lib "$JAR" --min-api 24 --output dexout classes/com/stzb/sim/*.class

cp app-unsigned.apk app-withdex.apk
(cd dexout && zip -q ../app-withdex.apk classes.dex)
zipalign -f 4 app-withdex.apk app-aligned.apk

[ -f debug.keystore ] || keytool -genkeypair -keystore debug.keystore -storepass android -keypass android \
  -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null
apksigner sign --ks debug.keystore --ks-pass pass:android --key-pass pass:android --out "$OUT" app-aligned.apk
apksigner verify "$OUT"
echo "APK: $OUT ($(du -h "$OUT" | cut -f1))"
