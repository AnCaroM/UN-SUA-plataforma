#!/usr/bin/env bash
# Run as the normal Raspberry Pi user, from a clone on the Pi itself.
set -euo pipefail
project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"
if [[ "$(uname -s)" != Linux || "$(uname -m)" != aarch64 ]]; then
  echo 'Este instalador requiere Linux ARM64 en la Raspberry.' >&2
  exit 1
fi
if [[ "$EUID" -eq 0 ]]; then
  echo 'Ejecuta este script con tu usuario normal, sin sudo.' >&2
  exit 1
fi
python3 -c 'import sys; assert sys.version_info >= (3, 11), "Se requiere Python 3.11 o posterior"'
node -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<20 || (major===20 && minor<9)) throw Error("Se requiere Node 20.9 o posterior")'
command -v npm >/dev/null
python3 -m venv .venv
.venv/bin/python -m pip install --only-binary=:all: -r requirements-rpi.txt
.venv/bin/python -m pytest -q
cd web
npm ci
npm run test:auth
UNSUA_LOW_MEMORY=1 NODE_OPTIONS=--max-old-space-size=1024 npm run build
printf '\nInstalación terminada. Para iniciar el panel:\n  cd "%s/web"\n  npm start\n' "$project_root"
printf '\nPara abrirlo desde el Mac:\n  ssh -N -L 3101:127.0.0.1:3100 un-sua@un-sua.local\n  http://127.0.0.1:3101\nAbre Inversor SAJ para ver las lecturas guardadas.\n'
