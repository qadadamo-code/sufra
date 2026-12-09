#!/bin/bash
# Builds public/westeros-station.apk (no Gradle). Needs ANDROID_HOME with build-tools;34.0.0 + platforms;android-34,
# and the signing keystore (KEYSTORE, KS_PASS env). Keep the same keystore for every build so updates install over it.
set -e
cd "$(dirname "$0")"
BT=$ANDROID_HOME/build-tools/34.0.0; JAR=$ANDROID_HOME/platforms/android-34/android.jar
rm -rf out && mkdir -p out/res out/gen out/cls out/dex
$BT/aapt2 compile --dir res -o out/res/res.zip
$BT/aapt2 link -I $JAR --manifest AndroidManifest.xml -o out/base.apk --java out/gen out/res/res.zip
javac -nowarn -source 11 -target 11 -encoding UTF-8 -classpath $JAR -d out/cls $(find src out/gen -name '*.java') 2>&1 | grep -v "warning:" || true
$BT/d8 --release --min-api 24 --lib $JAR --output out/dex $(find out/cls -name '*.class')
cp out/base.apk out/unsigned.apk && (cd out/dex && zip -q ../unsigned.apk classes.dex)
$BT/zipalign -f 4 out/unsigned.apk out/aligned.apk
$BT/apksigner sign --ks "$KEYSTORE" --ks-pass env:KS_PASS --out ../public/westeros-station.apk out/aligned.apk
$BT/apksigner verify ../public/westeros-station.apk && ls -la ../public/westeros-station.apk
