#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
android_dir=$(cd -- "$script_dir/.." && pwd -P)
web_public_dir=$(cd -- "$android_dir/../web/public" && pwd -P)
signing_properties=${LOVE_BOARD_SIGNING_PROPERTIES:-/home/parvez/.config/love-board/signing.properties}
android_sdk=${ANDROID_HOME:-/home/parvez/Android/Sdk}
java_home=${JAVA_HOME:-/usr/lib/jvm/java-17-openjdk-amd64}
apksigner_bin="$android_sdk/build-tools/36.0.0/apksigner"
release_apk="$android_dir/app/build/outputs/apk/release/app-release.apk"
staged_apk="$web_public_dir/love-board.apk"

if [[ ! -r "$signing_properties" ]]; then
  echo "Missing signing properties: $signing_properties" >&2
  exit 1
fi
if [[ ! -x "$apksigner_bin" ]]; then
  echo "Missing apksigner: $apksigner_bin" >&2
  exit 1
fi

export ANDROID_HOME="$android_sdk"
export JAVA_HOME="$java_home"
export LOVE_BOARD_SIGNING_PROPERTIES="$signing_properties"

cd "$android_dir"
./gradlew --no-daemon --max-workers=2 \
  -Dorg.gradle.jvmargs="-Xmx1200m -Dfile.encoding=UTF-8" \
  -Pkotlin.compiler.execution.strategy=in-process \
  clean test assembleRelease --console=plain
"$apksigner_bin" verify --print-certs "$release_apk"
install -m 0644 "$release_apk" "$staged_apk"
echo "Staged signed APK at $staged_apk"
