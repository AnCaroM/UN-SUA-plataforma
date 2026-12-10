"""Avisos de desconexión sobre una base sintética, con envíos falsos. Sin red."""
import json
from datetime import datetime

import pytest

from unsua import avisos
from unsua.saj import ZONE
from test_anomalias import Base

T0 = int(datetime(2026, 12, 9, 0, 0, tzinfo=ZONE).timestamp())   # medianoche en Bogotá
H = 3600


class Buzon:
    """Envíos falsos: WhatsApp y correo quedan en listas; se pueden hacer fallar."""

    def __init__(self):
        self.wa, self.mail = [], []
        self.wa_falla = self.mail_falla = False

    def whatsapp(self, p, texto):
        if self.wa_falla:
            raise OSError("sin red")
        self.wa.append((p["nombre"], texto))

    def correo(self, smtp, p, asunto, texto):
        if self.mail_falla:
            raise OSError("sin red")
        self.mail.append((p["nombre"], asunto, texto))


CONFIG = {"destinatarios": [{"nombre": "Ana", "correo": "ana@x.co", "whatsapp": "+573000000001", "callmebot": "111"},
                            {"nombre": "Luis", "correo": "luis@x.co"}],
          "correo": {"servidor": "smtp.x.co", "usuario": "u", "clave": "c"}}


@pytest.fixture
def planta(tmp_path):
    return Base(tmp_path / "saj.sqlite3")


@pytest.fixture
def buzon():
    return Buzon()


def ciclo(planta, tmp_path, buzon, ahora, config=CONFIG):
    planta.con.commit()
    return avisos.ciclo(config, planta.path, tmp_path / "avisos.sqlite3", ahora, wa=buzon.whatsapp, mail=buzon.correo, pausa=0)


def test_sin_lecturas_avisa_al_empezar_y_al_volver(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})                 # 09:00–10:00 normal
    assert ciclo(planta, tmp_path, buzon, T0 + 10 * H) == []
    # 10:00–10:20 sin nada: a las 10:20 ya pasaron 10 minutos.
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 20 * 60)
    assert asunto == "⚠️ UN-SUA: Sin lecturas" and "No se están guardando lecturas" in texto and "Raspberry" in texto
    assert [n for n, _ in buzon.wa] == ["Ana"] and [n for n, *_ in buzon.mail] == ["Luis"]   # sin WhatsApp: correo
    assert ciclo(planta, tmp_path, buzon, T0 + 10 * H + 21 * 60) == []                       # no se repite
    planta.minutos(T0 + 10 * H + 25 * 60, 5, inv={}, met={})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 30 * 60)
    assert asunto == "✅ UN-SUA: volvieron las lecturas" and "Duró 25 min" in texto
    assert len(buzon.wa) == 2 and len(buzon.mail) == 2


def test_inversor_sin_respuesta_de_dia_con_vatimetro(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    planta.minutos(T0 + 10 * H, 30, met={})                       # el inversor deja de responder a las 10:00
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 30 * 60)
    assert asunto == "⚠️ UN-SUA: El inversor no responde" and "vatímetro sí" in texto
    planta.minutos(T0 + 10 * H + 30 * 60, 5, inv={}, met={})
    [(asunto, _)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 36 * 60)
    assert asunto == "✅ UN-SUA: el inversor volvió a responder"


def test_inversor_de_noche_no_avisa(planta, tmp_path, buzon):
    planta.minutos(T0 + 17 * H, 120, met={})                      # 17:00–19:00 solo vatímetro
    assert ciclo(planta, tmp_path, buzon, T0 + 19 * H) == []


def test_inversor_que_sigue_sin_responder_a_las_16(planta, tmp_path, buzon):
    planta.minutos(T0 + 15 * H, 70, met={})
    planta.inv(T0 + 15 * H - 60)
    assert ciclo(planta, tmp_path, buzon, T0 + 15 * H + 30 * 60)[0][0] == "⚠️ UN-SUA: El inversor no responde"
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 16 * H + 10 * 60)
    assert asunto.startswith("ℹ️") and "seguía sin responder" in texto


def test_falla_breve_con_tension_baja_llega_en_un_solo_mensaje(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    planta.minutos(T0 + 10 * H, 3, inv={"status": 3, "fault_word_4": 2048}, met={"meter_l2_voltage_v": 95.0})
    assert ciclo(planta, tmp_path, buzon, T0 + 10 * H + 2 * 60) == []          # aún no se sabe si dura
    planta.minutos(T0 + 10 * H + 3 * 60, 7, inv={}, met={})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 10 * 60)
    assert asunto == "⚠️ UN-SUA: Falla del inversor: tensión baja en L2 (ya terminó)"
    assert "95" in texto and "Duró 3 min" in texto
    assert ciclo(planta, tmp_path, buzon, T0 + 10 * H + 11 * 60) == []


def test_falla_larga_avisa_al_empezar_y_al_terminar(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    planta.minutos(T0 + 10 * H, 8, inv={"status": 3, "fault_word_4": 2048}, met={})
    [(asunto, _)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 7 * 60)
    assert asunto == "⚠️ UN-SUA: Falla del inversor: tensión baja en L2"
    planta.minutos(T0 + 10 * H + 8 * 60, 8, inv={}, met={})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 16 * 60)
    assert asunto == "✅ UN-SUA: terminó la falla del inversor" and "Duró 8 min" in texto


def test_tension_de_desconexion_sin_falla_del_inversor(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    planta.minutos(T0 + 10 * H, 6, inv={}, met={"meter_l1_voltage_v": 98.0})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 6 * 60)
    assert asunto == "⚠️ UN-SUA: Tensión de la red en nivel de desconexión" and "L1 98" in texto
    planta.minutos(T0 + 10 * H + 6 * 60, 6, inv={}, met={})
    [(asunto, _)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 12 * 60)
    assert asunto == "✅ UN-SUA: la tensión volvió a la normalidad"


def test_tension_baja_sin_llegar_a_desconexion_no_avisa(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    planta.minutos(T0 + 10 * H, 5, inv={}, met={"meter_l1_voltage_v": 105.0})
    assert ciclo(planta, tmp_path, buzon, T0 + 10 * H + 6 * 60) == []


def test_lo_viejo_no_se_avisa_al_arrancar_y_lo_reciente_llega_como_resumen(planta, tmp_path, buzon):
    planta.minutos(T0 + 6 * H, 60, inv={}, met={})                # 06:00–07:00
    planta.minutos(T0 + 8 * H, 100, inv={}, met={})               # 08:00–09:40: hueco viejo de 07:00 a 08:00
    planta.minutos(T0 + 10 * H, 30, inv={}, met={})               # hueco reciente 09:40–10:00
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 30 * 60)
    assert asunto == "⚠️ UN-SUA: Sin lecturas (ya terminó)" and "Duró 20 min" in texto


def test_sin_internet_se_reintenta_y_dice_la_hora(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    buzon.wa_falla = buzon.mail_falla = True
    ciclo(planta, tmp_path, buzon, T0 + 10 * H + 20 * 60)
    assert buzon.wa == [] and buzon.mail == []
    buzon.wa_falla = buzon.mail_falla = False
    ciclo(planta, tmp_path, buzon, T0 + 10 * H + 45 * 60)
    assert len(buzon.wa) == 1 and len(buzon.mail) == 1             # una vez por persona, y el cierre aún no
    assert "(Aviso de las 10:20; no se pudo enviar antes.)" in buzon.wa[0][1]


def test_whatsapp_falla_y_va_por_correo(planta, tmp_path, buzon):
    planta.minutos(T0 + 9 * H, 60, inv={}, met={})
    buzon.wa_falla = True
    ciclo(planta, tmp_path, buzon, T0 + 10 * H + 20 * 60)
    assert sorted(n for n, *_ in buzon.mail) == ["Ana", "Luis"]


def test_corte_mas_largo_que_la_ventana_no_repite(planta, tmp_path, buzon):
    planta.minutos(T0 + 1 * H, 60, inv={}, met={})
    assert len(ciclo(planta, tmp_path, buzon, T0 + 2 * H + 15 * 60)) == 1
    for minuto in range(0, 8 * 60, 7):                              # 8 horas sin datos, revisando cada 7 min
        assert ciclo(planta, tmp_path, buzon, T0 + 2 * H + 16 * 60 + minuto * 60) == []
    planta.minutos(T0 + 10 * H, 5, inv={}, met={})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 10 * H + 6 * 60)
    assert asunto == "✅ UN-SUA: volvieron las lecturas" and "8 h" in texto


def test_config(tmp_path):
    p = tmp_path / "avisos.json"
    with pytest.raises(avisos.ConfigInvalida):
        avisos.cargar_config(p)
    p.write_text(json.dumps({"destinatarios": [{"nombre": "Luis", "correo": "luis@x.co"}]}))
    with pytest.raises(avisos.ConfigInvalida, match="ni correo"):
        avisos.cargar_config(p)
    p.write_text(json.dumps(CONFIG))
    assert len(avisos.cargar_config(p)["destinatarios"]) == 2


def test_callmebot_url_y_error():
    llamadas = []

    class R:
        def __init__(self, status, cuerpo):
            self.status, self.cuerpo = status, cuerpo
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def read(self, n):
            return self.cuerpo

    p = CONFIG["destinatarios"][0]
    avisos.whatsapp(p, "hola ñ", lambda url, timeout: llamadas.append(url) or R(200, b"Message queued"))
    assert "phone=%2B573000000001" in llamadas[0] and "apikey=111" in llamadas[0] and "text=hola+%C3%B1" in llamadas[0]
    with pytest.raises(RuntimeError):
        avisos.whatsapp(p, "x", lambda url, timeout: R(200, b"<b>ERROR</b> APIKey is invalid"))


def test_sec_c_caido_muchas_horas_con_intentos_fallidos(planta, tmp_path, buzon):
    planta.minutos(T0 + 1 * H, 60, inv={}, met={})
    for m in range(0, 9 * 60):
        planta.fallo(T0 + 2 * H + m * 60)                          # el recolector sigue intentando y falla
    vistos = []
    for minuto in range(15, 9 * 60, 5):
        vistos += ciclo(planta, tmp_path, buzon, T0 + 2 * H + minuto * 60)
    assert [a for a, _ in vistos] == ["⚠️ UN-SUA: Sin lecturas"] and "SEC-C" in vistos[0][1]
    planta.minutos(T0 + 11 * H, 5, inv={}, met={})
    [(asunto, texto)] = ciclo(planta, tmp_path, buzon, T0 + 11 * H + 6 * 60)
    assert asunto == "✅ UN-SUA: volvieron las lecturas" and "Duró 9 h" in texto
