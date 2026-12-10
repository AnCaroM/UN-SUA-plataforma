"""Acceso al conector en el modo remoto: las mismas reglas que web/lib/access.mjs.

Cloudflare Access inicia la sesión (OAuth para Claude) y envía a la Raspberry un
JWT firmado en `Cf-Access-Jwt-Assertion`. Aquí se comprueba de nuevo:

- `Host` exacto (la dirección pública del conector);
- firma RS256 con las claves del equipo, `iss`, `aud` de la aplicación y vencimiento;
- correo en la lista permitida.

Sin configuración completa responde 503: falla cerrado. El correo verificado se
pasa a las herramientas en la cabecera interna `x-unsua-correo` (la que llegue
de fuera se descarta).
"""
import json
import logging
import re

import anyio
import jwt

CABECERA = "x-unsua-correo"
LOCALES = {"127.0.0.1", "localhost"}
ISSUER = re.compile(r"^https://[a-z0-9-]+\.cloudflareaccess\.com$")
CLOUDFLARE = (b"cf-ray", b"cf-connecting-ip", b"cf-access-jwt-assertion")
log = logging.getLogger("unsua.conector.acceso")


class Denegado(Exception):
    """`motivo` y `correo` solo van al registro del servicio, no a la respuesta."""

    def __init__(self, estado, mensaje, motivo="", correo=""):
        super().__init__(mensaje)
        self.estado, self.mensaje, self.motivo, self.correo = estado, mensaje, motivo, correo


def configurado(config):
    if config.modo == "local":
        return True
    return (config.modo == "cloudflare" and bool(ISSUER.match(config.issuer)) and bool(config.aud)
            and bool(config.host) and bool(config.correos))


class Claves:
    """Claves públicas del equipo de Access, con caché (PyJWKClient)."""

    def __init__(self, issuer):
        self.cliente = jwt.PyJWKClient(f"{issuer}/cdn-cgi/access/certs", cache_keys=True, lifespan=3600, timeout=5)

    def clave(self, token):
        return self.cliente.get_signing_key_from_jwt(token).key


def verificar(config, token, clave):
    """Correo verificado del JWT, o Denegado."""
    try:
        datos = jwt.decode(token, clave, algorithms=["RS256"], audience=config.aud, issuer=config.issuer,
                           leeway=5, options={"require": ["exp", "iat", "sub", "email"]})
    except jwt.PyJWTError as e:
        raise Denegado(401, "Sesión inválida o vencida. Vuelve a iniciar sesión en el conector.", f"JWT: {type(e).__name__}")
    correo = str(datos.get("email") or "").strip().lower()
    if correo not in config.correos:
        raise Denegado(403, "Este correo no tiene acceso al conector de UN-SUA.", "correo fuera de la lista", correo)
    return correo


def _cabeceras(scope):
    return {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}


async def autorizar(config, scope, claves=None):
    """Correo de quien hace la petición ("local" en modo local), o Denegado."""
    h = _cabeceras(scope)
    host = h.get("host", "")
    if not configurado(config):
        raise Denegado(503, "El acceso remoto del conector aún no está configurado.", "sin configurar")
    if config.modo == "local":
        if host.rsplit(":", 1)[0] not in LOCALES or any(k.decode() in h for k in CLOUDFLARE):
            raise Denegado(403, "En modo local el conector solo acepta conexiones desde la propia máquina.", "modo local")
        return "local"
    if host != config.host:
        raise Denegado(403, "Dominio no permitido.", f"host {host[:80]!r}")
    token = h.get("cf-access-jwt-assertion", "")
    if not token or len(token) > 16384:
        raise Denegado(401, "Inicia sesión para usar el conector de UN-SUA.", "sin JWT de Access" if not token else "JWT demasiado largo")
    try:
        clave = await anyio.to_thread.run_sync(claves.clave, token)
    except Exception as e:
        raise Denegado(401, "No se pudo verificar la sesión. Vuelve a intentarlo.", f"claves de Access: {type(e).__name__}")
    return verificar(config, token, clave)


class Acceso:
    """Middleware ASGI delante de la app MCP."""

    def __init__(self, app, config, claves=None):
        self.app, self.config = app, config
        self.claves = claves or (Claves(config.issuer) if config.modo == "cloudflare" and configurado(config) else None)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        try:
            correo = await autorizar(self.config, scope, self.claves)
        except Denegado as d:
            h = _cabeceras(scope)
            log.warning("Acceso rechazado %s: %s%s · %s %s · %s", d.estado, d.motivo or d.mensaje,
                        f" · {d.correo}" if d.correo else "", scope.get("method", ""), scope.get("path", ""),
                        h.get("user-agent", "sin user-agent")[:120])
            cuerpo = json.dumps({"error": d.mensaje}, ensure_ascii=False).encode()
            await send({"type": "http.response.start", "status": d.estado,
                        "headers": [(b"content-type", b"application/json; charset=utf-8"), (b"cache-control", b"no-store")]})
            await send({"type": "http.response.body", "body": cuerpo})
            return
        cabeceras = [(k, v) for k, v in scope.get("headers", []) if k.lower() != CABECERA.encode()]
        cabeceras.append((CABECERA.encode(), correo.encode()))
        await self.app({**scope, "headers": cabeceras}, receive, send)
