"""python -m unsua.conector --http | --stdio [--escritura]

--http   servicio en 127.0.0.1:3200 (Streamable HTTP en /mcp), detrás de Cloudflare Access.
--stdio  para Claude Code o Claude Desktop en la misma máquina. Solo consulta, salvo --escritura.
"""
import argparse
import dataclasses

from .config import PUERTO, Config
from .servidor import app_http, crear


def main():
    p = argparse.ArgumentParser(prog="python -m unsua.conector", description="Conector MCP de UN-SUA")
    modo = p.add_mutually_exclusive_group(required=True)
    modo.add_argument("--http", action="store_true")
    modo.add_argument("--stdio", action="store_true")
    p.add_argument("--escritura", action="store_true", help="stdio: permite registrar, corregir y borrar")
    p.add_argument("--puerto", type=int, default=PUERTO)
    args = p.parse_args()
    config = Config.desde_entorno()
    if args.stdio:
        if args.escritura:
            config = dataclasses.replace(config, escritura=config.escritura | {"local"})
        crear(config, stdio=True).run("stdio")
        return
    import uvicorn
    uvicorn.run(app_http(config), host="127.0.0.1", port=args.puerto, proxy_headers=False, server_header=False,
                log_level="warning", access_log=False)


if __name__ == "__main__":
    main()
