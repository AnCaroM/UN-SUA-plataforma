#!/usr/bin/env bash
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ "$(uname -s)" != Linux || "$USER" != un-sua || "$root" != /home/un-sua/UN-SUA ]]; then
  echo 'Este servicio está configurado para un-sua en /home/un-sua/UN-SUA, en la Raspberry.' >&2
  exit 1
fi
.venv/bin/python -c 'import serial; from pymodbus.client import ModbusSerialClient'
sudo install -m 644 deploy/systemd/unsua-saj.service /etc/systemd/system/unsua-saj.service
sudo systemctl daemon-reload
sudo systemctl enable --now unsua-saj.service
sudo systemctl status unsua-saj.service --no-pager
