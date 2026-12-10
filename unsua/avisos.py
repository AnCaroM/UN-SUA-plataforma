"""Avisos de desconexión por WhatsApp (CallMeBot) o, en su defecto, por correo.

Corre en la Raspberry como el servicio `unsua-avisos` y revisa cada minuto las
lecturas guardadas. Avisa cuando empieza y cuando termina cada una de estas
situaciones:

- sin lecturas: ni el inversor ni el vatímetro guardan datos (regla `sin_datos`
  del detector: 10 minutos o más);
- el inversor no responde de 08:00 a 16:00 mientras el vatímetro sí (15 minutos o más);
- falla reportada por el inversor (regla `falla_inversor`, sin las de arranque);
- tensión de la red en nivel de desconexión del inversor (< 102 V o > 138 V);
- corriente residual de 30 mA o más (el inversor se desconecta).

Si la Raspberry se apaga o se queda sin internet no puede avisar: eso lo cubre
la alerta de salud del túnel de Cloudflare (docs/avisos.md). Cuando vuelve, los
mensajes pendientes se envían y el resumen del corte llega por aquí.

Configuración en `data/avisos.json` (modo 600, con claves: nunca se registran):

    {"destinatarios": [{"nombre": "Ana", "correo": "ana@correo", "whatsapp": "+573001234567", "callmebot": "123456"}],
     "correo": {"servidor": "smtp.gmail.com", "puerto": 587, "usuario": "cuenta@gmail.com",
                "clave": "contraseña de aplicación", "remitente": "UN-SUA <cuenta@gmail.com>"}}

Cada persona recibe por WhatsApp si tiene número y clave de CallMeBot; si no, o
si el envío falla, por correo. Lo que no se pudo enviar se reintenta cada minuto
durante 24 horas. Los mensajes solo llevan el estado de la planta.
"""
import argparse
from datetime import datetime, timedelta
from email.message import EmailMessage
import json
import logging
import os
from pathlib import Path
import smtplib
import sqlite3
import time
import urllib.parse
import urllib.request

from . import anomalias as an
from .saj import DB as SAJ_DB, INTERVAL, ZONE, reader

ROOT = Path(__file__).resolve().parents[1]
CONFIG = Path(os.environ.get("UNSUA_AVISOS_CONFIG", str(ROOT / "data/avisos.json")))
DB = Path(os.environ.get("UNSUA_AVISOS_DB", str(ROOT / "data/avisos.sqlite3")))
PANEL = "https://panel.un-sua.online/inversor#alertas"
CALLMEBOT = "https://api.callmebot.com/whatsapp.php"

VENTANA = 6 * 3600          # se revisan las últimas 6 horas
TERMINADO = 5 * 60          # sin muestras marcadas en 5 minutos, la situación terminó
BREVE = 5 * 60              # fallas, tensión y residual: se avisa al empezar solo si ya duran esto
EQUIPO = {"falla_inversor", "tension_red", "corriente_residual"}
RECIENTE = 30 * 60          # al arrancar no se avisa lo que terminó hace más de esto
INVERSOR_MIN = 15 * 60      # inversor sin responder de día
HORAS_SOL = (8, 16)         # horas centrales: el inversor siempre debería responder
CADUCA = 24 * 3600          # un mensaje sin enviar se descarta después de esto
MAX_POR_HORA = 12           # tope de mensajes nuevos por hora, contra ráfagas
PAUSA_WHATSAPP = 3          # segundos entre mensajes de CallMeBot

log = logging.getLogger("unsua.avisos")


class ConfigInvalida(ValueError):
    pass


# ---------- configuración ----------

def cargar_config(path=CONFIG):
    try:
        datos = json.loads(Path(path).read_text())
    except FileNotFoundError:
        raise ConfigInvalida(f"Falta {path}")
    except (OSError, json.JSONDecodeError) as e:
        raise ConfigInvalida(f"{path} no se puede leer: {e}")
    gente = datos.get("destinatarios")
    if not isinstance(gente, list) or not gente:
        raise ConfigInvalida("Faltan destinatarios")
    smtp = datos.get("correo") or None
    if smtp and not all(smtp.get(k) for k in ("servidor", "usuario", "clave")):
        raise ConfigInvalida("Al correo le falta servidor, usuario o clave")
    for p in gente:
        tiene_wa = bool(p.get("whatsapp") and p.get("callmebot"))
        if not tiene_wa and not (p.get("correo") and smtp):
            raise ConfigInvalida(f"{p.get('nombre') or p.get('correo') or 'Un destinatario'} no tiene WhatsApp ni correo utilizable")
    return {"destinatarios": gente, "correo": smtp}


def _clave(p):
    return p.get("correo") or p.get("whatsapp") or p.get("nombre")


# ---------- estado ----------

def conectar(path=DB):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.executescript("""
    CREATE TABLE IF NOT EXISTS situaciones (
      id TEXT PRIMARY KEY, regla TEXT NOT NULL, titulo TEXT NOT NULL, inicio INTEGER NOT NULL, fin INTEGER NOT NULL,
      visto INTEGER NOT NULL, abierta INTEGER NOT NULL, avisada INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mensajes (
      id INTEGER PRIMARY KEY, creado INTEGER NOT NULL, asunto TEXT NOT NULL, texto TEXT NOT NULL,
      entregado TEXT NOT NULL DEFAULT '[]', terminado INTEGER
    );
    """)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return con


# ---------- qué está pasando ----------

def _hora(t):
    return datetime.fromtimestamp(t, ZONE).strftime("%H:%M")


def _cuando(t, ahora):
    d = datetime.fromtimestamp(t, ZONE)
    hoy = datetime.fromtimestamp(ahora, ZONE).date()
    if d.date() == hoy:
        return f"hoy a las {d:%H:%M}"
    if d.date() == hoy - timedelta(days=1):
        return f"ayer a las {d:%H:%M}"
    return f"el {d.day} de {an.MESES[d.month - 1]} a las {d:%H:%M}"


def _inversor_sin_respuesta(inv, met, a, ahora):
    """Huecos de 15 minutos o más sin lecturas del inversor entre 08:00 y 16:00, con el vatímetro leyendo."""
    eventos = []
    dia = datetime.fromtimestamp(a, ZONE).date()
    while dia <= datetime.fromtimestamp(ahora, ZONE).date():
        ini_dia = int(datetime(dia.year, dia.month, dia.day, HORAS_SOL[0], tzinfo=ZONE).timestamp())
        fin_dia = int(datetime(dia.year, dia.month, dia.day, HORAS_SOL[1], tzinfo=ZONE).timestamp())
        desde, hasta = max(a, ini_dia), min(fin_dia, ahora - 2 * INTERVAL)
        dia += timedelta(days=1)
        if hasta <= desde:
            continue
        previo = desde - INTERVAL
        for t in [*[m["t"] for m in inv if desde <= m["t"] < hasta], None]:
            tope = hasta if t is None else t
            hueco_ini, hueco_fin = previo + INTERVAL, tope
            previo = t if t is not None else previo
            if hueco_fin - hueco_ini < INVERSOR_MIN:
                continue
            vatimetro = sum(1 for m in met if hueco_ini <= m["t"] < hueco_fin)
            if vatimetro * INTERVAL < (hueco_fin - hueco_ini) / 2:
                continue       # tampoco hay vatímetro: lo cubre «sin lecturas»
            sigue = t is None and hasta >= ahora - 2 * INTERVAL
            al_cierre = t is None and not sigue      # llegó a las 16:00 sin responder
            eventos.append({"id": f"inversor_sin_respuesta-{hueco_ini}", "regla": "inversor_sin_respuesta",
                            "titulo": "El inversor no responde", "inicio": hueco_ini, "fin": hueco_fin, "abierta": sigue,
                            "detalle": f"El inversor no responde desde {_cuando(hueco_ini, ahora)}, en horas de sol, "
                                       "mientras el vatímetro sí. Puede estar apagado, desconectado de la red o sin comunicación.",
                            "cierre": (f"A las {HORAS_SOL[1]}:00 el inversor seguía sin responder, después de "
                                       f"{an.duracion(hueco_fin - hueco_ini)}. Mañana se vuelve a revisar desde las {HORAS_SOL[0]}:00.")
                            if al_cierre else None})
    return eventos


def situaciones(saj_path=SAJ_DB, ahora=None):
    """Desconexiones en las últimas 6 horas, con `abierta` si siguen."""
    ahora = int(time.time() if ahora is None else ahora)
    a = ahora - VENTANA
    if not Path(saj_path).exists():
        return []
    con = reader(saj_path)
    try:
        inv = an.cargar(con, "saj_samples", an.INVERSOR, a, ahora + 1)
        met = an.cargar(con, "saj_meter_samples", an.VATIMETRO, a, ahora + 1)
        int_inv = an.intentos(con, "saj_attempts", a, ahora + 1)
        int_met = an.intentos(con, "saj_meter_attempts", a, ahora + 1)
        # El detector solo mira desde el primer intento de la ventana. Si antes de él hubo un corte
        # que empezó antes de las 6 horas (último intento previo), se arma aquí.
        previo = max((con.execute(f"SELECT MAX(timestamp) FROM {t} WHERE timestamp<?", (a,)).fetchone()[0] or 0
                      for t in ("saj_attempts", "saj_meter_attempts") if an.tabla(con, t)), default=0)
    finally:
        con.close()
    out = []
    primer = min([t for t, *_ in [*int_inv, *int_met]], default=None)
    if previo and (primer is None or primer - previo - INTERVAL >= 600):
        ini = previo + INTERVAL
        fin = ahora if primer is None else primer
        texto = "No hay intentos de lectura: el recolector está detenido o la Raspberry estuvo apagada o sin red."
        out.append({"id": f"sin_datos-{ini}", "regla": "sin_datos", "titulo": "Sin lecturas", "inicio": ini, "fin": fin,
                    "abierta": primer is None, "detalle": f"No se están guardando lecturas desde {_cuando(ini, ahora)}. {texto}"
                    if primer is None else f"No se guardaron lecturas durante {an.duracion(fin - ini)}, desde {_cuando(ini, ahora)}. {texto}"})
    sin_datos, _ = an.r_sin_datos(inv, met, int_inv, int_met, a, ahora, ahora)
    for e in sin_datos:
        if e["fuente"] == "inversor":
            continue           # solo el inversor: lo avisa _inversor_sin_respuesta, con su propio umbral
        causa = e["detalle"].split(". ", 1)[-1]
        out.append({"id": e["id"], "regla": "sin_datos", "titulo": "Sin lecturas", "inicio": e["inicio"], "fin": e["fin"],
                    "abierta": e["en_curso"], "detalle": f"No se están guardando lecturas desde {_cuando(e['inicio'], ahora)}. {causa}"
                    if e["en_curso"] else e["detalle"]})
    out += _inversor_sin_respuesta(inv, met, a, ahora)
    fallas, _ = an.r_falla_inversor(inv, met)
    for e in fallas:
        if e["severidad"] != "info":
            out.append({**_basico(e, ahora), "titulo": e["titulo"]})
    tension, _ = an.r_tension(met)
    avisadas = [f for f in out if f["regla"] == "falla_inversor"]
    for dia in tension:
        for ep in dia.get("episodios", []):
            graves = {f: v for f, v in ep["fases"].items() if v < an.V_DESCONEXION_BAJA or v > an.V_DESCONEXION_ALTA}
            # Si a la vez el inversor reportó la falla, ese aviso ya trae la tensión medida.
            if not graves or any(f["inicio"] <= ep["fin"] + an.HUECO and ep["inicio"] <= f["fin"] + an.HUECO for f in avisadas):
                continue
            fases = ", ".join(f"{f} {an.num(v)} V" for f, v in sorted(graves.items()))
            out.append({"id": f"tension_red-{ep['inicio']}", "regla": "tension_red", "titulo": "Tensión de la red en nivel de desconexión",
                        "inicio": ep["inicio"], "fin": ep["fin"], "abierta": ep["fin"] >= ahora - TERMINADO,
                        "detalle": f"La tensión llegó a {fases} desde {_cuando(ep['inicio'], ahora)}. "
                                   "Con menos de 102 V o más de 138 V el inversor debe desconectarse de la red."})
    residual, _ = an.r_umbral("corriente_residual", inv, "residual_current_ma", an.GFCI_MA, "alert", "Corriente residual alta",
                              "El inversor reportó {pico} mA de corriente residual; con un salto de 30 mA se desconecta.")
    out += [{**_basico(e, ahora), "titulo": e["titulo"]} for e in residual]
    return sorted(out, key=lambda s: s["inicio"])


def _basico(e, ahora):
    return {"id": e["id"], "regla": e["regla"], "inicio": e["inicio"], "fin": e["fin"],
            "abierta": e["fin"] >= ahora - TERMINADO, "detalle": e["detalle"]}


# ---------- mensajes ----------

def _apertura(s):
    return f"⚠️ UN-SUA: {s['titulo']}", f"{s['detalle']}\n\nPanel: {PANEL}"


def _cierre(s, ahora):
    if s.get("cierre"):
        return f"ℹ️ UN-SUA: {s['titulo']}", s["cierre"]
    dur = an.duracion(s["fin"] - s["inicio"])
    titulos = {"sin_datos": "volvieron las lecturas", "inversor_sin_respuesta": "el inversor volvió a responder",
               "tension_red": "la tensión volvió a la normalidad", "falla_inversor": "terminó la falla del inversor",
               "corriente_residual": "la corriente residual se normalizó"}
    texto = f"Duró {dur}: desde {_cuando(s['inicio'], ahora)} hasta {_cuando(s['fin'], ahora)}."
    return f"✅ UN-SUA: {titulos.get(s['regla'], 'se normalizó')}", texto


def _resumen(s, ahora):
    """Para lo que empezó y terminó entre dos revisiones (o mientras no había internet)."""
    return f"⚠️ UN-SUA: {s['titulo']} (ya terminó)", f"{s['detalle']}\nDuró {an.duracion(s['fin'] - s['inicio'])}, hasta las {_hora(s['fin'])}.\n\nPanel: {PANEL}"


def revisar(con, lista, ahora):
    """Compara lo detectado con lo ya avisado y deja en cola los mensajes nuevos."""
    nuevos = []
    vistos = set()
    for s in lista:
        fila = con.execute("SELECT id, abierta, avisada, inicio, fin FROM situaciones WHERE id=?", (s["id"],)).fetchone()
        if fila is None:
            # Si empezó antes de la ventana de 6 horas su inicio aparente se mueve cada minuto: es la
            # misma situación si se cruza en el tiempo con una ya registrada de la misma regla.
            fila = con.execute("SELECT id, abierta, avisada, inicio, fin FROM situaciones WHERE regla=? AND inicio<=? AND fin>=? "
                               "ORDER BY inicio LIMIT 1", (s["regla"], s["fin"], s["inicio"])).fetchone()
        if fila is None:
            if s["abierta"] and s["regla"] in EQUIPO and s["fin"] - s["inicio"] < BREVE:
                continue        # quizá dura poco: si termina antes, llega un solo mensaje con el resumen
            vistos.add(s["id"])
            reciente = s["abierta"] or s["fin"] >= ahora - RECIENTE
            if reciente:
                nuevos.append(_apertura(s) if s["abierta"] else _resumen(s, ahora))
            con.execute("INSERT INTO situaciones VALUES (?,?,?,?,?,?,?,?)",
                        (s["id"], s["regla"], s["titulo"], s["inicio"], s["fin"], ahora, int(s["abierta"]), int(reciente)))
            continue
        sid, abierta, avisada, inicio, fin = fila
        s = {**s, "id": sid, "inicio": min(s["inicio"], inicio)}
        vistos.add(sid)
        if abierta and not s["abierta"] and avisada:
            nuevos.append(_cierre(s, ahora))
        con.execute("UPDATE situaciones SET abierta=?, fin=?, visto=? WHERE id=?",
                    (int(abierta and s["abierta"]), max(fin, s["fin"]), ahora, sid))
    # Lo que seguía abierto y ya no aparece (por ejemplo, llegaron las lecturas que faltaban).
    for sid, regla, titulo, avisada in con.execute("SELECT id, regla, titulo, avisada FROM situaciones WHERE abierta=1").fetchall():
        if sid not in vistos:
            if avisada:
                nuevos.append((f"✅ UN-SUA: {titulo}", "Ya no se detecta."))
            con.execute("UPDATE situaciones SET abierta=0, visto=? WHERE id=?", (ahora, sid))
    con.execute("DELETE FROM situaciones WHERE abierta=0 AND visto<?", (ahora - 3 * VENTANA,))
    hora = con.execute("SELECT COUNT(*) FROM mensajes WHERE creado>?", (ahora - 3600,)).fetchone()[0]
    for asunto, texto in nuevos:
        if hora >= MAX_POR_HORA:
            log.warning("Tope de %s mensajes por hora: no se envía «%s»", MAX_POR_HORA, asunto)
            continue
        con.execute("INSERT INTO mensajes (creado, asunto, texto) VALUES (?,?,?)", (ahora, asunto, texto))
        hora += 1
    con.commit()
    return nuevos


# ---------- envío ----------

def whatsapp(p, texto, abrir=urllib.request.urlopen):
    url = CALLMEBOT + "?" + urllib.parse.urlencode({"phone": p["whatsapp"], "text": texto, "apikey": p["callmebot"]})
    with abrir(url, timeout=20) as r:
        cuerpo = r.read(2000).decode("utf-8", "replace")
        # CallMeBot no documenta la respuesta: se toma como fallo un estado distinto de 200 o un texto de error.
        if r.status != 200 or any(k in cuerpo.lower() for k in ("apikey is invalid", "error:", "<b>error")):
            raise RuntimeError(f"CallMeBot respondió {r.status}")


def correo(smtp, p, asunto, texto, smtp_cls=smtplib.SMTP):
    m = EmailMessage()
    m["From"] = smtp.get("remitente") or smtp["usuario"]
    m["To"] = p["correo"]
    m["Subject"] = asunto
    m.set_content(texto)
    with smtp_cls(smtp["servidor"], int(smtp.get("puerto") or 587), timeout=30) as s:
        s.starttls()
        s.login(smtp["usuario"], smtp["clave"])
        s.send_message(m)


def entregar(p, asunto, texto, config, wa=whatsapp, mail=correo):
    """Canal usado ('whatsapp' o 'correo'), o None si no salió por ninguno."""
    if p.get("whatsapp") and p.get("callmebot"):
        try:
            wa(p, f"{asunto}\n{texto}")
            return "whatsapp"
        except Exception as e:
            log.warning("WhatsApp a %s falló (%s); se intenta por correo", p.get("nombre") or "destinatario", type(e).__name__)
    if p.get("correo") and config.get("correo"):
        try:
            mail(config["correo"], p, asunto, texto)
            return "correo"
        except Exception as e:
            log.warning("Correo a %s falló (%s)", p.get("nombre") or "destinatario", type(e).__name__)
    return None


def enviar_pendientes(con, config, ahora, wa=whatsapp, mail=correo, pausa=PAUSA_WHATSAPP):
    gente = config["destinatarios"]
    enviados = 0
    for mid, creado, asunto, texto, entregado in con.execute(
            "SELECT id, creado, asunto, texto, entregado FROM mensajes WHERE terminado IS NULL ORDER BY id").fetchall():
        listos = set(json.loads(entregado))
        if ahora - creado > CADUCA:
            log.warning("Se descarta «%s»: no se pudo enviar en 24 horas", asunto)
            con.execute("UPDATE mensajes SET terminado=? WHERE id=?", (ahora, mid))
            continue
        demora = f"\n\n(Aviso de las {_hora(creado)}; no se pudo enviar antes.)" if ahora - creado > 10 * 60 else ""
        for p in gente:
            if _clave(p) in listos:
                continue
            canal = entregar(p, asunto, texto + demora, config, wa, mail)
            if canal:
                listos.add(_clave(p))
                enviados += 1
                if canal == "whatsapp" and pausa:
                    time.sleep(pausa)
        hecho = all(_clave(p) in listos for p in gente)
        con.execute("UPDATE mensajes SET entregado=?, terminado=? WHERE id=?", (json.dumps(sorted(listos)), ahora if hecho else None, mid))
        con.commit()
    return enviados


def ciclo(config, saj_path=SAJ_DB, db=DB, ahora=None, **envio):
    ahora = int(time.time() if ahora is None else ahora)
    con = conectar(db)
    try:
        nuevos = revisar(con, situaciones(saj_path, ahora), ahora)
        enviar_pendientes(con, config, ahora, **envio)
        return nuevos
    finally:
        con.close()


def main():
    parser = argparse.ArgumentParser(prog="python -m unsua.avisos", description="Avisos de desconexión de UN-SUA")
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--servicio", action="store_true", help="revisa cada minuto (systemd)")
    modo.add_argument("--revisar", action="store_true", help="una revisión y sale")
    modo.add_argument("--probar", action="store_true", help="envía un mensaje de prueba a cada destinatario")
    modo.add_argument("--estado", action="store_true", help="muestra lo que se detecta ahora, sin enviar")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if args.estado:
        for s in situaciones():
            print(f"{'ABIERTA ' if s['abierta'] else 'terminó '} {s['titulo']}: {s['detalle']}")
        return
    config = cargar_config()
    if args.probar:
        for p in config["destinatarios"]:
            canal = entregar(p, "✅ UN-SUA: prueba de avisos", "Si te llega este mensaje, los avisos de desconexión de UN-SUA funcionan.", config)
            print(f"{p.get('nombre') or _clave(p)}: {canal or 'NO SE PUDO ENVIAR'}")
            time.sleep(PAUSA_WHATSAPP)
        return
    if args.revisar:
        ciclo(config)
        return
    log.info("Avisos de UN-SUA: %s destinatarios, revisión cada minuto", len(config["destinatarios"]))
    while True:
        try:
            ciclo(config)
        except Exception:
            log.exception("Falló una revisión de avisos")
        time.sleep(60)


if __name__ == "__main__":
    main()
