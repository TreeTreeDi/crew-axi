#!/usr/bin/env bash
# Build a release CrewAXI.app bundle for Apple Silicon (arm64).
# Ad-hoc signed unless CODESIGN_IDENTITY (or --identity) is set.
# Does not install into /Applications and does not bundle Node, crew-axi, or fonts.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: build-app.sh [--output PATH/CrewAXI.app] [--identity IDENTITY]

Build a release CrewAXI.app for Apple Silicon (arm64).

  --output PATH     Destination .app bundle (default: macos/.build/CrewAXI.app)
  --identity ID     codesign identity. Defaults to $CODESIGN_IDENTITY, or
                    ad-hoc ("-") when unset.

Requires macOS on Apple Silicon. Never copies OPPO Sans or other font binaries.
EOF
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_NAME="CrewAXI"
OUTPUT="${SCRIPT_DIR}/.build/${APP_NAME}.app"
IDENTITY="${CODESIGN_IDENTITY:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output)
      OUTPUT="${2:?--output requires a path}"
      shift 2
      ;;
    --identity)
      IDENTITY="${2:?--identity requires a value}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: build-app.sh must run on macOS" >&2
  exit 1
fi
if [[ "$(uname -m)" != "arm64" ]]; then
  echo "error: Apple Silicon (arm64) required, found $(uname -m)" >&2
  exit 1
fi

if [[ "${OUTPUT}" != *.app ]]; then
  echo "error: --output must be a .app path, got ${OUTPUT}" >&2
  exit 1
fi

VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "${REPO_ROOT}/package.json")"
if [[ -z "${VERSION}" ]]; then
  echo "error: could not read version from package.json" >&2
  exit 1
fi

echo "Building ${APP_NAME} (release, arm64, v${VERSION})..."
cd "${SCRIPT_DIR}"
swift build -c release --arch arm64
BIN_DIR="$(swift build -c release --arch arm64 --show-bin-path)"
BIN_PATH="${BIN_DIR}/${APP_NAME}"
if [[ ! -x "${BIN_PATH}" ]]; then
  echo "error: built binary not found at ${BIN_PATH}" >&2
  exit 1
fi

FILE_OUT="$(file "${BIN_PATH}")"
echo "${FILE_OUT}"
if ! grep -qi "arm64" <<<"${FILE_OUT}"; then
  echo "error: binary is not arm64" >&2
  exit 1
fi

CONTENTS="${OUTPUT}/Contents"
MACOS_DIR="${CONTENTS}/MacOS"
RESOURCES_DIR="${CONTENTS}/Resources"

echo "Bundling ${OUTPUT}..."
rm -rf "${OUTPUT}"
mkdir -p "${MACOS_DIR}" "${RESOURCES_DIR}"
cp "${BIN_PATH}" "${MACOS_DIR}/${APP_NAME}"
chmod +x "${MACOS_DIR}/${APP_NAME}"
if [[ -f "${SCRIPT_DIR}/Resources/AppIcon.icns" ]]; then
  cp "${SCRIPT_DIR}/Resources/AppIcon.icns" "${RESOURCES_DIR}/AppIcon.icns"
fi

cat > "${CONTENTS}/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>CrewAXI</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>dev.crewaxi.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>CrewAXI</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
PLIST

if [[ -z "${IDENTITY}" ]]; then
  IDENTITY="-"
fi

if [[ "${IDENTITY}" == "-" ]]; then
  echo "Ad-hoc signing ${OUTPUT}..."
  codesign --force --deep --sign - "${OUTPUT}"
else
  echo "Signing ${OUTPUT} with ${IDENTITY}..."
  codesign --force --deep --options runtime --sign "${IDENTITY}" "${OUTPUT}"
fi

echo "Built ${OUTPUT} (v${VERSION}, arm64)"
