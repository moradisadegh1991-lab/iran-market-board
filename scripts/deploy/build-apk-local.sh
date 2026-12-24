#!/usr/bin/env bash
set -Eeuo pipefail

BOARD_URL="${1:-https://market.anzanagenticai.ir}"
BOARD_URL="${BOARD_URL%/}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${APK_OUT_DIR:-/opt/market-live/apk}"
VENV="${TTS_VENV:-/opt/market-live/tts-venv}"

export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"
export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-/opt/android-gradle-cache}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/34.0.0:$PATH"

mkdir -p "$OUT_DIR"

# 1. Isolated Python venv for pinned sherpa-onnx + onnxruntime quantization & smoke test
if [[ ! -x "$VENV/bin/python3" ]] || ! "$VENV/bin/python3" -c "import sherpa_onnx, onnxruntime, numpy, onnx" 2>/dev/null; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install --quiet --upgrade pip
  "$VENV/bin/pip" install --quiet sherpa-onnx==1.13.8 numpy onnxruntime==1.30.0 onnx==1.23.2
fi

cd "$ROOT"

# 2. Verify Java/JS SMS parser parity
npx tsx scripts/native-sms-test.ts

# 3. Export static Next.js bundle for the APK
node scripts/build-app-web.mjs "$BOARD_URL"
rm -rf "$ROOT/.app-build"

# 4. Prepare Capacitor Android project + built-in Persian voices (amir, ganji_adabi, ganji, haaniye)
cd "$ROOT/android-app"
npm install --no-audit --no-fund
PATH="$VENV/bin:$PATH" node scripts/fetch-tts.mjs
"$VENV/bin/python3" scripts/tts-smoke.py

npx cap add android || echo "android/ already present"
npx cap sync android
node scripts/wire-native-plugin.mjs
npm run icons

# 5. Monotonic versionCode (>= 60 so it updates cleanly over earlier CI builds)
COUNTER_FILE="$OUT_DIR/.build-number"
if [[ -f "$COUNTER_FILE" ]]; then
  BUILD_NUM=$(( $(cat "$COUNTER_FILE") + 1 ))
else
  BUILD_NUM=60
fi
sed -i -E "s/versionCode [0-9]+/versionCode $BUILD_NUM/; s/versionName \"[^\"]*\"/versionName \"2.$BUILD_NUM\"/" android/app/build.gradle

# 6. Fixed CI signing key (preserves app data on in-place update)
cp ci/ci-release.jks android/app/release.keystore
export KEYSTORE_PASSWORD="${KEYSTORE_PASSWORD:-malimann-ci}"
export KEY_ALIAS="${KEY_ALIAS:-malimann}"
export KEY_PASSWORD="${KEY_PASSWORD:-malimann-ci}"
if ! grep -q "signingConfigs" android/app/build.gradle; then
  cat >> android/app/build.gradle <<'GRADLE'

// appended by build-apk-local.sh
android {
    signingConfigs {
        release {
            storeFile file('release.keystore')
            storePassword System.getenv('KEYSTORE_PASSWORD')
            keyAlias System.getenv('KEY_ALIAS')
            keyPassword System.getenv('KEY_PASSWORD')
        }
    }
    buildTypes {
        release {
            signingConfig signingConfigs.release
            minifyEnabled false
        }
    }
}
GRADLE
fi

# 7. Compile signed release APK
cd "$ROOT/android-app/android"
chmod +x gradlew
./gradlew assembleRelease --no-daemon

APK="$(find "$ROOT/android-app/android" -name '*release*.apk' | head -1)"
[[ -f "$APK" ]] || { echo "Release APK not found" >&2; exit 1; }

# 8. Verify APK integrity (icons, SMS receivers, voice, amir/ganji/haaniye, WakeService + KWS)
AAPT="$ANDROID_HOME/build-tools/34.0.0/aapt2"
RES="$("$AAPT" dump resources "$APK")"
grep -q "drawable/ic_stat_mali" <<<"$RES"
grep -q "mipmap/ic_launcher_foreground" <<<"$RES"
MF="$("$AAPT" dump xmltree --file AndroidManifest.xml "$APK")"
for x in SmsAskReceiver android.provider.Telephony.SMS_RECEIVED android.permission.RECEIVE_SMS SmsChoiceReceiver android.permission.RECORD_AUDIO android.speech.RecognitionService android.intent.action.TTS_SERVICE WakeService WakeBootReceiver android.permission.FOREGROUND_SERVICE_MICROPHONE android.permission.SYSTEM_ALERT_WINDOW; do
  grep -q "$x" <<<"$MF" || { echo "Missing in manifest: $x" >&2; exit 1; }
done
ZIP="$(unzip -l "$APK")"
for v in amir ganji haaniye; do
  grep -q "assets/tts-fa/voices/$v/model.onnx" <<<"$ZIP" || { echo "Missing voice: $v" >&2; exit 1; }
done
for f in encoder.int8.onnx decoder.onnx joiner.int8.onnx tokens.txt; do
  grep -q "assets/tts-fa/kws/$f" <<<"$ZIP" || { echo "Missing kws/$f" >&2; exit 1; }
done

NAME="mali-man-${BUILD_NUM}.apk"
cp "$APK" "$OUT_DIR/$NAME"
chmod 0644 "$OUT_DIR/$NAME"
ln -sfn "$NAME" "$OUT_DIR/mali-man-latest.apk"
echo "$BUILD_NUM" > "$COUNTER_FILE"

echo "LOCAL_APK_READY=$OUT_DIR/$NAME"
echo "LOCAL_APK_LATEST=$OUT_DIR/mali-man-latest.apk"
du -h "$OUT_DIR/$NAME"
