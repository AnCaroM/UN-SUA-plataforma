"""Configuración del conector, leída del entorno (en la Raspberry, `data/conector.env`)."""
from dataclasses import dataclass, field
import os
from pathlib import Path

from .. import facturas, medidor
from ..saj import DB as SAJ_DB

ROOT = Path(__file__).resolve().parents[2]
PUERTO = 3200
MAX_ESCRITURAS_HORA = 30
MAX_CARACTERES = 100_000


def _correos(texto):
    return frozenset(c.strip().lower() for c in (texto or "").split(",") if c.strip())


@dataclass(frozen=True)
class Config:
    saj_db: Path = SAJ_DB
    medidor_db: Path = medidor.DB
    facturas_db: Path = facturas.DB
    registro_db: Path = ROOT / "data/conector.sqlite3"
    # Modo remoto: "cloudflare" (JWT de Access) o "local" (solo 127.0.0.1, para pruebas).
    modo: str = "local"
    host: str = ""
    issuer: str = ""
    aud: str = ""
    correos: frozenset = field(default_factory=frozenset)
    # Quién puede escribir. "local" es la identidad de stdio y del modo local.
    escritura: frozenset = field(default_factory=frozenset)
    datos_personales: bool = True
    max_escrituras_hora: int = MAX_ESCRITURAS_HORA
    max_caracteres: int = MAX_CARACTERES

    @classmethod
    def desde_entorno(cls, env=None):
        env = os.environ if env is None else env
        ruta = lambda clave, defecto: Path(env.get(clave) or defecto)
        return cls(
            saj_db=ruta("UNSUA_SAJ_DB", SAJ_DB),
            medidor_db=ruta("UNSUA_MEDIDOR_DB", medidor.DB),
            facturas_db=ruta("UNSUA_FACTURAS_DB", facturas.DB),
            registro_db=ruta("UNSUA_CONECTOR_DB", ROOT / "data/conector.sqlite3"),
            modo=(env.get("UNSUA_MCP_AUTH") or "local").strip(),
            host=(env.get("UNSUA_MCP_HOST") or "").strip().lower(),
            issuer=(env.get("UNSUA_MCP_ISSUER") or "").strip().rstrip("/"),
            aud=(env.get("UNSUA_MCP_AUD") or "").strip(),
            correos=_correos(env.get("UNSUA_MCP_EMAILS")),
            escritura=_correos(env.get("UNSUA_MCP_ESCRITURA")),
            datos_personales=(env.get("UNSUA_MCP_DATOS_PERSONALES", "1").strip() != "0"),
        )
