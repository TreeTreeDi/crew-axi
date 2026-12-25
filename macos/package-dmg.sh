#!/usr/bin/env bash
# Package CrewAXI.app + /Applications symlink into a compressed Apple Silicon DMG.
# Works locally and on GitHub Actions macos-14. Never installs into /Applications.
# Never bundles Node, crew-axi, Factory, auto-updaters, or font binaries (OPPO Sans 4.0
# is a local system font name only).
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: package-dmg.sh [--output-dir DIR] [--dry-run] [--identity IDENTITY]

Build a release CrewAXI.app for Apple Silicon and wrap it in a UDZO .dmg:

  CrewAXI-<version>-arm64.dmg

  --output-dir DIR  Where to write the DMG (default: <repo>/release-artifacts)
  --dry-run         Compile and stage the DMG payload, skip hdiutil
  --identity ID     Forwarded to build-app.sh (ad-hoc when unset)

The staging folder contains CrewAXI.app and an /Applications symlink so users
can drag-install. Output is gitignored; do not commit .dmg files.
EOF
}

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
OUTPUT_DIR="${REPO_ROOT}/release-artifacts"
DRY_RUN=0
IDENTITY_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --output-dir)
      OUTPUT_DIR="${2:?--output-dir requires a path}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --identity)
      IDENTITY_ARGS=(--identity "${2:?--identity requires a value}")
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
  echo "error: package-dmg.sh must run on macOS" >&2
  exit 1
fi
if [[ "$(uname -m)" != "arm64" ]]; then
  echo "error: Apple Silicon (arm64) required, found $(uname -m)" >&2
  exit 1
fi

if [[ "${OUTPUT_DIR}" != /* ]]; then
  OUTPUT_DIR="$(pwd)/${OUTPUT_DIR}"
fi
mkdir -p "${OUTPUT_DIR}"

VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "${REPO_ROOT}/package.json")"
DMG_NAME="CrewAXI-${VERSION}-arm64.dmg"
DMG_PATH="${OUTPUT_DIR}/${DMG_NAME}"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/crewaxi-dmg.XXXXXX")"
cleanup() {
  rm -rf "${STAGE}"
}
trap cleanup EXIT

echo "Staging DMG payload in ${STAGE}..."
if [[ ${#IDENTITY_ARGS[@]} -gt 0 ]]; then
  "${SCRIPT_DIR}/build-app.sh" --output "${STAGE}/CrewAXI.app" "${IDENTITY_ARGS[@]}"
else
  "${SCRIPT_DIR}/build-app.sh" --output "${STAGE}/CrewAXI.app"
fi
ln -s /Applications "${STAGE}/Applications"

if [[ ! -d "${STAGE}/CrewAXI.app/Contents/MacOS" ]]; then
  echo "error: CrewAXI.app was not staged" >&2
  exit 1
fi
if [[ ! -L "${STAGE}/Applications" ]]; then
  echo "error: /Applications symlink missing from DMG payload" >&2
  exit 1
fi

FONT_HITS="$(find "${STAGE}/CrewAXI.app" \( -name '*.woff' -o -name '*.woff2' -o -name '*.ttf' -o -name '*.otf' -o -name '*.eot' \) 2>/dev/null || true)"
if [[ -n "${FONT_HITS}" ]]; then
  echo "error: refusing to package font binaries (OPPO Sans 4.0 is a system font name only):" >&2
  echo "${FONT_HITS}" >&2
  exit 1
fi

echo "Payload:"
echo "  ${STAGE}/CrewAXI.app"
echo "  ${STAGE}/Applications -> /Applications"
echo "Would write: ${DMG_PATH}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "Dry-run: skipping hdiutil. Staging left only until exit."
  exit 0
fi

rm -f "${DMG_PATH}"
echo "Creating compressed DMG with hdiutil..."
hdiutil create \
  -volname "CrewAXI" \
  -srcfolder "${STAGE}" \
  -ov \
  -format UDZO \
  -imagekey zlib-level=9 \
  "${DMG_PATH}"

if [[ ! -f "${DMG_PATH}" ]]; then
  echo "error: DMG was not created at ${DMG_PATH}" >&2
  exit 1
fi

SIZE="$(stat -f%z "${DMG_PATH}")"
echo "Created ${DMG_PATH} (${SIZE} bytes)"
file "${DMG_PATH}"
hdiutil imageinfo "${DMG_PATH}" | grep -E 'Format|Size|Checksum' || hdiutil imageinfo "${DMG_PATH}" | head -n 20
