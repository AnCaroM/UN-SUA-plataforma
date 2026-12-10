from datetime import datetime
import pytest
from unsua.saj import ZONE, poll_once
from unsua.agent import validate, audit
from unsua.agent_tools import MonitoringTools
from test_saj import adapter


def test_real_tools_and_daily_counter(tmp_path):
    path=tmp_path/'saj.db'
    now=datetime(2026,11,22,15,3,45,tzinfo=ZONE)
    a,_=adapter()
    poll_once(a,path,int(now.timestamp())-10)
    t=MonitoringTools(path=path,now=now)
    assert t.get_current_status()['source']=='saj_rs485'
    assert t.get_history()['summary']['mean']==1234
    assert t.get_system_info()['inverter']=='SAJ R6-10K-T2-32-LV'
    an=t.get_anomalies()
    assert an['available'] is True and {r['nombre'] for r in an['rules']} and an['count']==len(an['events'])
    assert set(an['counts'])=={'alertas','avisos','informativos'}
    assert {r['estado'] for r in an['rules']}<={'evaluada','sin evaluar'}
    assert all(e['severidad'] in ('alerta','aviso','informativo') for e in an['events'])
    assert t.get_anomalies(min_severity='alerta')['available'] is True
    assert t.get_energy()['total']==0  # fixture counter; zero is a valid value
    assert t.get_energy(start='2026-11-22T12:00:00-05:00')['available'] is False


def test_no_database_created_on_read(tmp_path):
    p=tmp_path/'absent.db'
    assert MonitoringTools(path=p).get_current_status()['empty']
    assert not p.exists()


def test_sources_and_variable_allowlist(tmp_path):
    assert validate({'question':'hola'})[1]=='saj'
    with pytest.raises(ValueError): validate({'question':'hola','source':'python'})
    with pytest.raises(ValueError): validate({'question':'hola','history':[{'role':'system','text':'x'}]})
    with pytest.raises(ValueError): MonitoringTools(path=tmp_path/'x').get_history('DROP TABLE')


def test_relative_comparison_uses_server_clock():
    from unsua.agent import comparison_arguments
    now=datetime(2026,10,22,14,0,tzinfo=ZONE)
    args=comparison_arguments('Compara la temperatura media de hoy con ayer',{'variable':'temperature_c','start_a':'2026-10-01'},now)
    assert args['start_a']=='2026-10-22T00:00:00-05:00'
    assert args['end_a']=='2026-10-22T14:00:00-05:00'
    assert args['start_b']=='2026-10-21T00:00:00-05:00'
    assert args['end_b']==args['start_a']
    explicit={'start_a':'2026-10-01'}
    assert comparison_arguments('Hoy compara con ayer y 2026-10-01',explicit,now)==explicit


def test_reasoning_and_unparsed_calls_never_reach_ui():
    from unsua.agent import clean_response
    assert clean_response('Private reasoning</think>Final answer')=='Final answer'
    for text in ['', '<think>unfinished', '<tool_call>{}</tool_call>', '</think>']:
        with pytest.raises(RuntimeError): clean_response(text)


def test_unsupported_all_clear_is_not_presented_as_fact():
    from unsua.agent import grounded_response
    text=grounded_response('Hoy se generó 1 kWh. No hay alertas activas. Datos reales.',[])
    assert 'No hay alertas' not in text
    assert 'no fueron evaluadas' in text
    evidence=[{'name':'get_anomalies','result':{'available':False,'count':0}}]
    assert 'No hay alertas' not in grounded_response('No hay alertas.',evidence)
    evidence[0]['result']['available']=True
    assert grounded_response('No hay alertas.',evidence)=='No hay alertas.'


@pytest.fixture
def agent_files(tmp_path, monkeypatch):
    # Never read the installation's key or configuration.
    from unsua import agent
    for name in ("OPENAI_API_KEY", "UNSUA_AI_PROVIDER", "UNSUA_AI_MODEL"): monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(agent, "CONFIG", tmp_path / "agente.json")
    monkeypatch.setattr(agent, "KEY_FILE", tmp_path / "openai-key")
    return agent, tmp_path


def write_key(path, mode=0o600, key="sk-proj-" + "a" * 40):
    path.write_text(key + "\n"); path.chmod(mode)


def test_openai_is_used_once_its_key_is_in_place(agent_files):
    agent, tmp = agent_files
    assert agent.settings() == {"provider": "ollama", "model": "unsua-qwen3:4b", "key": None}
    write_key(tmp / "openai-key")
    assert agent.settings() == {"provider": "openai", "model": "gpt-6-luna", "key": "sk-proj-" + "a" * 40}
    (tmp / "agente.json").write_text('{"model": "gpt-5-mini"}')
    assert agent.settings()["model"] == "gpt-5-mini"
    (tmp / "agente.json").write_text('{"provider": "ollama"}')
    assert agent.settings() == {"provider": "ollama", "model": "unsua-qwen3:4b", "key": None}


@pytest.mark.parametrize("mode,key,config,message", [
    (0o644, "sk-proj-" + "a" * 40, None, "permisos"),
    (0o600, "hola", None, "no contiene"),
    (0o600, "sk-proj-" + "a" * 40, '{"provider": "claude"}', "Proveedor"),
    (0o600, "sk-proj-" + "a" * 40, '{"model": "gpt; rm"}', "Modelo"),
    (0o600, "sk-proj-" + "a" * 40, '{"key": "x"}', "solo admite"),
])
def test_a_bad_setup_is_explained_without_echoing_the_key(agent_files, mode, key, config, message):
    agent, tmp = agent_files
    write_key(tmp / "openai-key", mode, key)
    if config: (tmp / "agente.json").write_text(config)
    result = agent.status()
    assert result["available"] is False and message in result["message"] and key not in result["message"]


def test_openai_status_names_the_problem(agent_files, monkeypatch):
    import io
    from urllib.error import HTTPError, URLError
    agent, tmp = agent_files
    write_key(tmp / "openai-key")
    seen = []
    def fake(code):
        def urlopen(request, timeout):
            seen.append((request.full_url, request.get_header("Authorization")))
            if code == 200: return io.BytesIO(b"{}")
            if code is None: raise URLError("down")
            raise HTTPError(request.full_url, code, "x", {}, None)
        return urlopen
    for code, text in [(200, "Agente listo"), (401, "rechazó la API key"), (404, "no está disponible"), (429, "créditos"), (None, "Sin conexión")]:
        monkeypatch.setattr(agent, "urlopen", fake(code))
        result = agent.status()
        assert result["available"] is (code == 200) and text in result["message"] and result["provider"] == "OpenAI"
    assert seen[0] == ("https://api.openai.com/v1/models/gpt-6-luna", "Bearer sk-proj-" + "a" * 40)


def test_reasoning_models_call_tools_through_the_responses_api(agent_files):
    from strands.models.openai import OpenAIModel
    from strands.models.openai_responses import OpenAIResponsesModel
    agent, _ = agent_files
    key = "sk-proj-" + "a" * 40
    plain = agent.build_model({"provider": "openai", "model": "gpt-4.1-mini", "key": key})
    assert isinstance(plain, OpenAIModel) and plain.get_config()["params"]["temperature"] == 0
    for model in ("gpt-6-luna", "gpt-5.4-mini", "o3"):
        thinking = agent.build_model({"provider": "openai", "model": model, "key": key})
        assert isinstance(thinking, OpenAIResponsesModel) and thinking.get_config()["params"] == {"max_output_tokens": 2500, "reasoning": {"effort": "low"}}


def test_chat_stops_before_the_model_when_setup_is_missing(agent_files, tmp_path):
    agent, tmp = agent_files
    (tmp / "agente.json").write_text('{"provider": "openai"}')
    result = agent.answer({"question": "¿Cómo va la producción?"}, tmp_path / "saj.db")
    assert result == {"error": "Falta la API key de OpenAI en data/openai-key"}


def test_expired_openai_key_message(monkeypatch):
    import io
    from urllib.error import HTTPError
    import unsua.agent as agent
    body = b'{"error":{"code":"expired_secret_key","type":"invalid_request_error"}}'
    def fail(*a, **k): raise HTTPError("u", 401, "Unauthorized", {}, io.BytesIO(body))
    monkeypatch.setattr(agent, "urlopen", fail)
    r = agent.status({"provider": "openai", "model": "m", "key": "sk-x"})
    assert r["available"] is False and "venció" in r["message"]
    def fail_plain(*a, **k): raise HTTPError("u", 401, "Unauthorized", {}, io.BytesIO(b"{}"))
    monkeypatch.setattr(agent, "urlopen", fail_plain)
    assert agent.status({"provider": "openai", "model": "m", "key": "sk-x"})["message"] == "OpenAI rechazó la API key"


def _ebsa(mes, desde, hasta, ant, act, tarifa, total, extra=None):
    venta = round((act - ant) * tarifa)
    return {"mes": mes, "desde": desde, "hasta": hasta, "cuenta": "466889383", "documento": f"DOC-{mes}", "totalPagar": total,
            "cliente": {"nombre": "Cliente Privado", "direccion": "Calle Secreta 1", "municipio": "Tunja"},
            "tecnicos": {"medidorActiva": "9983513", "iua": "1001180001"}, "nota": "nota privada",
            "activa": {"anterior": ant, "actual": act, "consumoMes": act - ant, "totalConsumo": act - ant},
            "liquidacion": {"valorUnitario": tarifa, "valorVenta": venta, "porcentaje": 20, "subsidioContribucion": round(venta * .2)},
            "cu": {"g": 300.1, "t": 50, "d": 290, "cv": 160, "pr": 70, "r": 20, "cf": 0},
            "detalle": [{"concepto": "Valor factura periodo", "valor": venta}, {"concepto": "CONTRIBUCIONES", "valor": round(venta * .2)},
                        {"concepto": "Ajuste Decena", "valor": -2}, *(extra or [])],
            "externos": [{"concepto": "I.A.P AC-MPAL-029-1998", "valor": 110000}], "meta": {"metaKwh": 1012, "kwhPenalizados": 0}}


def test_bills_tool_gives_figures_without_personal_data(tmp_path):
    from unsua import facturas
    db = tmp_path / "facturas.sqlite3"
    for f in (_ebsa("2026-01", "2025-12-20", "2026-01-18", 32105, 32926, 884.9164, 980800),
              _ebsa("2026-03", "2026-02-19", "2026-03-19", 33870, 34714, 909.8136, 1036640),
              _ebsa("2026-11", "2026-10-18", "2026-11-24", 40534, 41478, 956.8596, 1858410, [{"concepto": "Penalización Prog Ahorro", "valor": 638991}])):
        facturas.apply({"accion": "guardar", "datos": f}, db)
    tools = MonitoringTools("saj", 1, tmp_path / "saj.sqlite3", facturas_path=db)
    r = tools.get_bills()
    assert r["available"] and r["meses"] == ["2026-01", "2026-03", "2026-11"]
    assert r["meses_faltantes_en_el_rango"][:2] == ["2026-02", "2026-04"] and len(r["meses_faltantes_en_el_rango"]) == 8
    ene, _, nov = r["facturas"]
    assert ene["consumo_kwh"] == 821 and ene["dias"] == 29 and ene["tarifa_kwh"] == 884.9164 and ene["alumbrado_y_externos"] == 110000
    assert nov["penalizacion"] == 638991 and nov["otros_cargos"] is None and nov["ajuste_decena"] == -2
    assert r["resumen"]["total_pagado"] == 980800 + 1036640 + 1858410 and r["resumen"]["mes_tarifa_max"] == "2026-11"
    texto = str(r)
    for privado in ("Cliente Privado", "Calle Secreta", "466889383", "DOC-", "9983513", "1001180001", "nota privada"):
        assert privado not in texto
    assert tools.get_bills("2026-02", "2026-03")["meses"] == ["2026-03"]
    assert tools.get_bills("2027-01")["available"] is False
    with pytest.raises(ValueError):
        tools.get_bills("marzo")
    assert MonitoringTools("saj", 1, tmp_path / "saj.sqlite3", facturas_path=tmp_path / "vacia.sqlite3").get_bills()["available"] is False


def test_meter_readings_tool_compares_with_sec_c_without_serial_or_notes(tmp_path):
    from unsua import medidor
    from unsua.demand import poll_meter
    from unsua.saj import connect
    from test_demand import NIGHT, adapter
    med_db, saj_db = tmp_path / "medidor.sqlite3", tmp_path / "saj.sqlite3"
    t0 = int(datetime(2026, 12, 1, 0, 0, tzinfo=ZONE).timestamp())
    dia = 86400
    a, _ = adapter(NIGHT)                                   # 2142 W importados, nada exportado
    poll_meter(a, saj_db, t0)
    con = connect(saj_db)                                   # dos días de muestras, una por minuto
    payload = con.execute("SELECT payload FROM saj_meter_samples").fetchone()[0]
    with con:
        con.executemany("INSERT INTO saj_meter_samples VALUES (?,?)", [(t0 + m * 60, payload) for m in range(1, 2 * 1440)])
    con.close()
    now = t0 + 5 * dia
    con = medidor.connect(med_db)
    medidor.configure(con, {"tipo": "convencional", "exportacion": "retrocede", "marca": "PAFAL", "serie": "SERIE-PRIVADA",
                            "notas": "nota del medidor"}, now)
    for t, v, nota in ((t0, 1000.0, "foto"), (t0 + dia, 1052.0, "lectura privada"), (t0 + 3 * dia, 1150.0, "")):
        medidor.save_reading(con, {"timestamp": t, "importacion_kwh": v, "nota": nota}, now)
    medidor.save_bill(con, {"desde": "2026-10-25", "hasta": "2026-11-30", "lectura_anterior": 900, "lectura_actual": 999,
                            "consumo_kwh": 99, "tarifa_kwh": 1000, "cargos": [], "total": 99000}, now)
    con.close()
    tools = MonitoringTools("saj", 1, saj_db, now=datetime.fromtimestamp(now, ZONE), medidor_path=med_db)
    r = tools.get_meter_readings()
    assert r["available"] and r["count"] == 3 and r["medidor"]["marca"] == "PAFAL" and "retrocede" not in r["medidor"]["al_exportar"]
    primera, segunda, tercera = r["lecturas"]
    assert primera["fecha"] == "2026-12-01T00:00" and primera["desde_la_anterior"] is None
    d = segunda["desde_la_anterior"]
    # 2142 W durante un día = 51,4 kWh; el disco avanzó 52.
    assert d["avance_kwh"] == 52.0 and d["dias"] == 1.0 and d["sec_c"]["importado_kwh"] == 51.4
    assert d["esperado_segun_sec_c_kwh"] == 51.4 and d["diferencia_kwh"] == 0.6
    d = tercera["desde_la_anterior"]                        # el SEC-C solo cubrió la mitad
    assert d["avance_kwh_dia"] == 49.0 and "esperado_segun_sec_c_kwh" not in d and d["comparacion"].startswith("no concluyente")
    s = r["resumen"]
    assert s["avance_kwh"] == 150.0 and s["promedio_kwh_dia"] == 50.0 and s["ultima_factura"]["avance_desde_factura_kwh"] == 151.0
    e = r["lectura_estimada_ahora"]                         # sin muestras después de la última lectura
    assert "lectura_kwh" not in e and e["motivo_sin_dato"].startswith("El SEC-C no tiene")
    texto = str(r)
    for privado in ("SERIE-PRIVADA", "nota del medidor", "lectura privada", "foto"):
        assert privado not in texto
    assert tools.get_meter_readings("2026-12-02", "2026-12-03")["count"] == 1
    assert tools.get_meter_readings("2027-01-01")["available"] is False
    with pytest.raises(ValueError):
        tools.get_meter_readings("diciembre")
    assert MonitoringTools("saj", 1, saj_db, medidor_path=tmp_path / "vacia.sqlite3").get_meter_readings()["available"] is False


def test_consumption_tool_averages_complete_days_only(tmp_path):
    from unsua.demand import poll_meter
    from unsua.saj import connect
    from test_demand import NIGHT, adapter
    med_db, saj_db = tmp_path / "medidor.sqlite3", tmp_path / "saj.sqlite3"
    t0 = int(datetime(2026, 12, 7, 0, 0, tzinfo=ZONE).timestamp())   # lunes
    dia = 86400
    a, _ = adapter(NIGHT)                                   # 2142 W importados, nada generado
    poll_meter(a, saj_db, t0)
    con = connect(saj_db)                                   # lunes completo, martes medio día
    payload = con.execute("SELECT payload FROM saj_meter_samples").fetchone()[0]
    with con:
        con.executemany("INSERT INTO saj_meter_samples VALUES (?,?)", [(t0 + m * 60, payload) for m in range(1, 1440 + 720)])
    con.close()
    tools = MonitoringTools("saj", 1, saj_db, now=datetime.fromtimestamp(t0 + 3 * dia + 3600, ZONE), medidor_path=med_db)
    r = tools.get_consumption("2026-12-06", "2026-12-10", "day")
    assert r["available"] and r["desde"] == "2026-12-07" and r["dias_completos"] == 1
    lunes, martes, miercoles, jueves = r["dias"]
    assert lunes["dia_semana"] == "lunes" and lunes["excluido"] is None
    assert lunes["demanda_kwh"] == lunes["importado_kwh"] == round(2142 * 24 / 1000, 2)
    assert martes["excluido"] == "el SEC-C midió 50 % del día" and miercoles["excluido"] == "el SEC-C midió 0 % del día"
    assert jueves["excluido"] == "día en curso"
    assert martes["demanda_kwh"] is None and martes["cobertura_pct"] == 50.0
    w = tools.get_consumption("2026-12-06", "2026-12-10", "weekday")
    assert w["mayor_demanda"] == w["menor_demanda"] == "lunes" and w["minimo_dias_por_dia_semana"] == 0
    assert [f["dias_usados"] for f in w["por_dia_semana"]] == [1, 0, 0, 0, 0, 0, 0]
    h = tools.get_consumption("2026-12-06", "2026-12-10", "hour")
    assert len(h["por_hora"]) == 24 and h["por_hora"][0]["horas_usadas"] == 1 and h["por_hora"][5]["demanda_promedio_kwh"] == 2.142
    for args in (("2026-12-10", "2026-12-06"), ("", "2026-12-11"), ("2026-01-01", "2026-12-10"), ("ayer", "")):
        with pytest.raises(ValueError):
            tools.get_consumption(*args)
    with pytest.raises(ValueError):
        tools.get_consumption(grouping="month")
    assert MonitoringTools("saj", 1, tmp_path / "nada.sqlite3", medidor_path=med_db).get_consumption()["available"] is False
