#!/usr/bin/env bash
# Instala el conector MCP como servicio. Se ejecuta una vez, en la Raspberry, con el usuario un-sua (pide sudo).
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
if [[ "$(uname -s)" != Linux || "$USER" != un-sua || "$root" != /home/un-sua/UN-SUA ]]; then
  echo 'Este servicio está configurado para un-sua en /home/un-sua/UN-SUA, en la Raspberry.' >&2
  exit 1
fi
env_file=data/conector.env
if [[ ! -f "$env_file" ]]; then
  echo "Falta $env_file (ver docs/mcp.md). Sin él el conector no arranca." >&2
  exit 1
fi
chmod 600 "$env_file"
.venv/bin/python -c 'import jwt, uvicorn; from mcp.server.mcpserver import MCPServer; from unsua.conector.config import Config; from unsua.conector.acceso import configurado; c = Config.desde_entorno(dict(l.strip().split("=", 1) for l in open("data/conector.env") if "=" in l and not l.startswith("#"))); assert configurado(c), "data/conector.env incompleto: revisa UNSUA_MCP_HOST, ISSUER, AUD y EMAILS"'
sudo install -m 644 deploy/systemd/unsua-mcp.service /etc/systemd/system/unsua-mcp.service
sudo systemctl daemon-reload
sudo systemctl enable --now unsua-mcp.service
sudo systemctl status unsua-mcp.service --no-pager
