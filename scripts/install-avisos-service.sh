#!/usr/bin/env bash
# Instala los avisos de desconexión como servicio. Se ejecuta una vez, en la Raspberry, con el usuario un-sua (pide sudo).
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ "$(uname -s)" != Linux || "$USER" != un-sua || "$root" != /home/un-sua/UN-SUA ]]; then
  echo 'Este servicio está configurado para un-sua en /home/un-sua/UN-SUA, en la Raspberry.' >&2
  exit 1
fi
config=data/avisos.json
if [[ ! -f "$config" ]]; then
  echo "Falta $config (ver docs/avisos.md)." >&2
  exit 1
fi
chmod 600 "$config"
.venv/bin/python -c 'from unsua.avisos import cargar_config; c = cargar_config(); print(len(c["destinatarios"]), "destinatarios")'
sudo install -m 644 deploy/systemd/unsua-avisos.service /etc/systemd/system/unsua-avisos.service
sudo systemctl daemon-reload
sudo systemctl enable --now unsua-avisos.service
sudo systemctl status unsua-avisos.service --no-pager
