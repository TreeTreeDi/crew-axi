#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="CrewAXI"
INSTALL_DIR="/Applications"
APP_BUNDLE="${INSTALL_DIR}/${APP_NAME}.app"

# Gracefully stop existing instance if running
pkill -x "${APP_NAME}" >/dev/null 2>&1 || true
pkill -f "crew-axi config ui --port 0 --no-open" >/dev/null 2>&1 || true
sleep 0.3

"${SCRIPT_DIR}/build-app.sh" --output "${APP_BUNDLE}"

echo "Done! Installed at ${APP_BUNDLE}"
echo "Launch with: open ${APP_BUNDLE}"
