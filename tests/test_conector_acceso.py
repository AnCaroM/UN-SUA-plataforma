"""Acceso remoto del conector MCP: JWT de Cloudflare Access con claves efímeras, sin red."""
import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from starlette.testclient import TestClient

from unsua.conector.config import Config
from unsua.conector.servidor import app_http

ISSUER = "https://equipo.cloudflareaccess.com"
HOST = "mcp.un-sua.online"
CLAVE = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTRA = rsa.generate_private_key(public_exponent=65537, key_size=2048)


class Claves:
    def clave(self, token):
        return CLAVE.public_key()


def token(correo="ana@ejemplo.co", aud="aud-mcp", iss=ISSUER, exp=600, firma=CLAVE, **extra):
    ahora = int(time.time())
    datos = {"sub": "u1", "iat": ahora, "exp": ahora + exp, "aud": aud, "iss": iss, "email": correo, **extra}
    return jwt.encode(datos, firma, algorithm="RS256")


@pytest.fixture
def config(tmp_path):
    return Config(saj_db=tmp_path / "saj.sqlite3", medidor_db=tmp_path / "medidor.sqlite3", facturas_db=tmp_path / "facturas.sqlite3",
                  registro_db=tmp_path / "conector.sqlite3", modo="cloudflare", host=HOST, issuer=ISSUER, aud="aud-mcp",
                  correos=frozenset({"ana@ejemplo.co", "luis@ejemplo.co"}), escritura=frozenset({"ana@ejemplo.co"}))


def llamar(cliente, metodo, params=None, jwt_=None, host=HOST, extra=None):
    h = {"host": host, "accept": "application/json, text/event-stream", "content-type": "application/json",
         "mcp-protocol-version": "2025-06-18", **(extra or {})}
    if jwt_:
        h["cf-access-jwt-assertion"] = jwt_
    cuerpo = {"jsonrpc": "2.0", "id": 1, "method": metodo, "params": params or {}}
    return cliente.post("/mcp", headers=h, content=json.dumps(cuerpo))


def iniciar(cliente, jwt_):
    return llamar(cliente, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                          "clientInfo": {"name": "prueba", "version": "1"}}, jwt_)


def test_sesion_valida_entra_y_lista_herramientas(config):
    with TestClient(app_http(config, Claves()), base_url=f"https://{HOST}") as c:
        r = iniciar(c, token())
        assert r.status_code == 200, r.text
        assert r.json()["result"]["serverInfo"]["name"] == "UN-SUA"
        r = llamar(c, "tools/list", jwt_=token())
        nombres = {t["name"] for t in r.json()["result"]["tools"]}
        assert {"estado_actual", "registrar_lectura_medidor", "borrar_factura_ebsa"} <= nombres


@pytest.mark.parametrize("caso,estado", [
    ({"jwt_": None}, 401),
    ({"jwt_": token(exp=-60)}, 401),
    ({"jwt_": token(aud="otra")}, 401),
    ({"jwt_": token(iss="https://otro.cloudflareaccess.com")}, 401),
    ({"jwt_": token(firma=OTRA)}, 401),
    ({"jwt_": token(correo="intruso@ejemplo.co")}, 403),
    ({"jwt_": token(), "host": "otro.un-sua.online"}, 403),
])
def test_rechazos(config, caso, estado, caplog):
    with TestClient(app_http(config, Claves()), base_url=f"https://{HOST}") as c:
        r = llamar(c, "tools/list", **caso)
        assert r.status_code == estado and "error" in r.json()
    # Cada rechazo queda en el registro del servicio con su motivo, para poder diagnosticarlo.
    [linea] = [x.getMessage() for x in caplog.records if x.name == "unsua.conector.acceso"]
    assert linea.startswith(f"Acceso rechazado {estado}: ") and "POST /mcp" in linea


def test_rechazo_registra_motivo_y_correo(config, caplog):
    with TestClient(app_http(config, Claves()), base_url=f"https://{HOST}") as c:
        llamar(c, "tools/list", jwt_=token(aud="otra"))
        llamar(c, "tools/list", jwt_=token(correo="intruso@ejemplo.co"), extra={"user-agent": "codex/1.0"})
    lineas = [x.getMessage() for x in caplog.records if x.name == "unsua.conector.acceso"]
    assert "JWT: InvalidAudienceError" in lineas[0]
    assert "correo fuera de la lista · intruso@ejemplo.co" in lineas[1] and "codex/1.0" in lineas[1]
    assert not any("eyJ" in l for l in lineas)       # nunca se registra el JWT


def test_sin_configurar_falla_cerrado(config):
    import dataclasses
    sin = dataclasses.replace(config, aud="")
    with TestClient(app_http(sin, Claves()), base_url=f"https://{HOST}") as c:
        assert llamar(c, "tools/list", jwt_=token()).status_code == 503


def test_escritura_por_correo_y_cabecera_interna_no_se_puede_falsificar(config):
    args = {"name": "configurar_medidor", "arguments": {"tipo": "convencional"}}
    with TestClient(app_http(config, Claves()), base_url=f"https://{HOST}") as c:
        # Luis entra pero solo consulta, aunque intente hacerse pasar por Ana con la cabecera interna.
        r = llamar(c, "tools/call", args, token(correo="luis@ejemplo.co"), extra={"x-unsua-correo": "ana@ejemplo.co"})
        res = r.json()["result"]
        assert res["isError"] and "solo de consulta" in res["content"][0]["text"]
        r = llamar(c, "tools/call", args, token(correo="ana@ejemplo.co"))
        res = r.json()["result"]
        assert not res["isError"], res
        assert res["structuredContent"]["medidor"]["tipo"] == "convencional"
    from unsua.conector import registro
    [accion] = registro.ultimas(config.registro_db)
    assert accion["correo"] == "ana@ejemplo.co" and accion["herramienta"] == "configurar_medidor"


def test_modo_local_solo_desde_la_maquina(tmp_path):
    local = Config(saj_db=tmp_path / "saj.sqlite3", registro_db=tmp_path / "r.sqlite3")
    with TestClient(app_http(local), base_url="http://127.0.0.1:3200") as c:
        assert llamar(c, "tools/list", host="127.0.0.1:3200").status_code == 200
        assert llamar(c, "tools/list", host="127.0.0.1:3200", extra={"cf-ray": "x"}).status_code == 403
        assert llamar(c, "tools/list", host=HOST).status_code == 403
