"""Read-only SAJ R6 map 0x6000, verified on R6G2103J2616E07595.

No writes, broadcast, settings scan, simulated fallback or meter bus access.
Optional SEC-C power snapshots are stored independently of inverter availability.
"""
import argparse
import csv
from datetime import datetime, timezone
import io
import json
import math
import os
from pathlib import Path
import sqlite3
import time

from .storage import collector_lock, AcquisitionError, stored_sample
from zoneinfo import ZoneInfo
ZONE = ZoneInfo("America/Bogota")

ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("UNSUA_SAJ_DB", str(ROOT / "data/saj.sqlite3")))
SERIAL = "R6G2103J2616E07595"
PORT = "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_BG03CUDX-if00-port0"
INTERVAL = 60
MAP = "saj-r6-6000-v1"
# key, label, unit, register, scale, signed, width, group
FIELDS = [
    ("daily_energy_kwh", "Energía generada en el día del inversor", "kWh", 0x600A, .01, False, 2, "Energía"),
    ("total_energy_kwh", "Energía acumulada del inversor", "kWh", 0x6004, .01, False, 2, "Energía"),
    ("status", "Estado del inversor", "", 0x6013, 1, False, 1, "Estado"),
    ("ac_power_w", "Potencia activa AC total", "W", 0x601D, 1, False, 2, "Salida AC"),
    ("reactive_power_var", "Potencia reactiva AC total", "var", 0x601F, 1, True, 2, "Salida AC"),
    ("power_factor", "Factor de potencia total", "", 0x6021, .001, True, 1, "Salida AC"),
]
for phase, base in enumerate((0x6022, 0x6028, 0x602E), 1):
    for offset, suffix, label, unit, scale, signed in (
        (0, "voltage_v", "Tensión fase–neutro", "V", .1, False),
        (1, "current_a", "Corriente", "A", .01, False),
        (2, "frequency_hz", "Frecuencia", "Hz", .01, False),
        (3, "dc_injection_ma", "Componente DC de corriente", "mA", 1, True),
        (4, "power_w", "Potencia activa", "W", 1, False),
        (5, "power_factor", "Factor de potencia", "", .001, True),
    ):
        FIELDS.append((f"l{phase}_{suffix}", f"L{phase} · {label}", unit, base + offset, scale, signed, 1, "Fases AC"))
FIELDS += [
    ("neutral_earth_v", "Tensión neutro–tierra", "V", 0x6034, .1, False, 1, "Diagnóstico"),
    ("residual_current_ma", "Corriente residual reportada", "mA", 0x6035, 1, True, 1, "Diagnóstico"),
    ("bus_voltage_v", "Tensión del bus DC interno", "V", 0x6036, .1, False, 1, "Diagnóstico"),
    ("bus_mid_voltage_v", "Tensión media del bus DC", "V", 0x6037, .1, False, 1, "Diagnóstico"),
    ("heatsink_temperature_c", "Temperatura del disipador", "°C", 0x6038, .1, True, 1, "Temperaturas"),
    ("internal_temperature_c", "Temperatura interior", "°C", 0x603C, .1, True, 1, "Temperaturas"),
]
for pv, base in enumerate((0x6045, 0x6048), 1):
    for offset, suffix, label, unit, scale in ((0, "voltage_v", "Tensión DC", "V", .1), (1, "current_a", "Corriente DC", "A", .01), (2, "power_w", "Potencia DC reportada", "W", 1)):
        FIELDS.append((f"pv{pv}_{suffix}", f"PV{pv} · {label}", unit, base + offset, scale, False, 1, "Entradas solares"))
# Additional documented fields in the SAME verified block; no extra device IO.
FIELDS += [
    ("yearly_energy_kwh","Energía generada en el año del inversor","kWh",0x6006,.01,False,2,"Energía"),
    ("monthly_energy_kwh","Energía generada en el mes del inversor","kWh",0x6008,.01,False,2,"Energía"),
    ("total_work_hours","Horas de funcionamiento acumuladas","h",0x600C,.1,False,2,"Funcionamiento"),
    ("daily_work_hours","Horas de funcionamiento del día","h",0x600E,.1,False,1,"Funcionamiento"),
    ("error_count","Contador de errores reportado","eventos",0x600F,1,False,1,"Diagnóstico"),
    ("error_sequence","Secuencia del historial de errores","código",0x6010,1,False,1,"Diagnóstico"),
    ("settings_sequence","Secuencia de parámetros reportada","código",0x6011,1,False,1,"Diagnóstico"),
    ("reconnection_countdown_s","Cuenta regresiva comunicada por el inversor","s",0x601A,1,False,1,"Funcionamiento"),
    ("additional_energy_kwh","Contador energético adicional · periodo no confirmado","kWh",0x601B,.01,False,2,"Diagnóstico"),
]
for word in range(6):
    FIELDS.append((f"fault_word_{word+1}",f"Palabra de fallas {word+1} · código original","código",0x6014+word,1,False,1,"Códigos de fallas"))

CATALOG = [{"key": k, "label": label, "unit": unit, "register": f"0x{address:04X}", "group": group, "aggregation":"last" if unit in ("kWh","h","código","eventos") or k in ("status","reconnection_countdown_s") else "mean"} for k, label, unit, address, _, _, _, group in FIELDS]


def decode(registers):
    if len(registers) != 75 or any(type(v) is not int or not 0 <= v <= 65535 for v in registers):
        raise AcquisitionError("Bloque SAJ incompleto o inválido")
    values = {}
    for key, _, _, address, scale, signed, width, _ in FIELDS:
        words = registers[address - 0x6000:address - 0x6000 + width]
        raw = words[0] if width == 1 else (words[0] << 16) | words[1]
        if raw == (1 << (width * 16)) - 1:
            values[key] = None
        else:
            if signed and raw & (1 << (width * 16 - 1)):
                raw -= 1 << (width * 16)
            values[key] = round(raw * scale, 6)
    # Only reject unmistakably incompatible frames. Preserve zeros and fault states.
    if values["status"] not in (None, 1, 2, 3):
        raise AcquisitionError("Estado incompatible con el mapa SAJ 0x6000")
    for key in ("pv1_voltage_v", "pv2_voltage_v", "bus_voltage_v"):
        if values[key] is not None and values[key] > 1200:
            raise AcquisitionError(f"Escala incompatible: {key}")
    return values


def ascii_words(words):
    return b"".join(v.to_bytes(2, "big") for v in words).decode("ascii", errors="replace").strip("\x00 ")


class IdentityError(AcquisitionError):
    """El equipo responde, pero no es el R6 validado."""


def config_path():
    return Path(os.environ.get("UNSUA_SAJ_CONFIG", ROOT / "data/saj-connection.json"))


def connection_config():
    """Explicit transport selection; a TCP failure never opens the serial bus."""
    path = config_path()
    try:
        config = json.loads(path.read_text()) if path.exists() else {}
    except (OSError, ValueError) as exc:
        raise AcquisitionError("No se pudo leer la configuración de conexión SAJ") from exc
    if not isinstance(config, dict) or set(config) - {"transport", "host", "tcp_port", "serial_port", "meter"} or (config and "transport" not in config):
        raise AcquisitionError("Configuración de conexión SAJ inválida")
    meter = config.get("meter")
    if meter not in (None, "sec-c-v1"):
        raise AcquisitionError("Perfil de vatímetro no validado")
    transport = os.environ.get("UNSUA_SAJ_TRANSPORT", config.get("transport", "serial"))
    if transport not in ("serial", "tcp"):
        raise AcquisitionError("Transporte SAJ inválido: usa serial o tcp")
    if transport == "serial":
        if meter is not None:
            raise AcquisitionError("El vatímetro SEC-C requiere TCP")
        port = os.environ.get("UNSUA_SAJ_PORT", config.get("serial_port", PORT))
        if not isinstance(port, str) or not port:
            raise AcquisitionError("Puerto serie SAJ inválido")
        return {"transport": "serial", "port": port}
    host = os.environ.get("UNSUA_SAJ_HOST", config.get("host"))
    if not isinstance(host, str) or not host or any(c.isspace() for c in host) or "/" in host:
        raise AcquisitionError("Indica la IP o nombre local del SEC-C en la configuración SAJ")
    port = os.environ.get("UNSUA_SAJ_TCP_PORT", config.get("tcp_port", 502))
    if isinstance(port, bool) or not str(port).isdigit() or not 1 <= int(port) <= 65535:
        raise AcquisitionError("Puerto TCP SAJ inválido")
    result = {"transport": "tcp", "host": host, "port": int(port)}
    if meter is not None: result["meter"] = meter
    return result


class SajAdapter:
    def __init__(self, client=None, expected_serial=None, config=None):
        self.expected_serial = expected_serial or os.environ.get("UNSUA_SAJ_SERIAL", SERIAL)
        config = config or connection_config()
        self.transport = config["transport"]
        self.source = "saj_modbus_tcp" if self.transport == "tcp" else "saj_rs485"
        if client is None:
            if self.transport == "tcp":
                from pymodbus.client import ModbusTcpClient
                client = ModbusTcpClient(config["host"], port=config["port"], timeout=4, retries=0)
            else:
                from pymodbus.client import ModbusSerialClient
                client = ModbusSerialClient(config["port"], baudrate=9600, bytesize=8, parity="N", stopbits=1, timeout=2, retries=0)
        self.client = client

    def block(self, address, count):
        result = self.client.read_holding_registers(address, count=count, device_id=1)
        if result.isError():
            raise AcquisitionError(f"SAJ 0x{address:04X}: {result}")
        words = result.registers
        if len(words) != count or any(type(v) is not int or not 0 <= v <= 65535 for v in words):
            raise AcquisitionError(f"Bloque incompleto en 0x{address:04X}")
        return words

    def read(self, timestamp):
        from pymodbus.exceptions import ModbusException
        try:
            if not self.client.connect():
                raise AcquisitionError("No se pudo conectar al SEC-C por Modbus TCP" if self.transport == "tcp" else "No se pudo abrir el adaptador USB–RS485")
            identity = self.block(0x8F00, 29)
            serial = ascii_words(identity[3:13])
            if serial != self.expected_serial or identity[0] != 45 or identity[1] != 10000:
                raise IdentityError(f"Identidad distinta del R6 validado: {serial}")
            raw = self.block(0x6000, 75)
            values = decode(raw)
            clock = None
            try:
                clock = datetime(raw[0], raw[1] >> 8, raw[1] & 255, raw[2] >> 8, raw[2] & 255, raw[3] >> 8).isoformat()
            except ValueError:
                pass
            return {"timestamp": timestamp, "source": self.source, "transport": self.transport, "map": MAP,
                    "device": {"serial": serial, "productCode": ascii_words(identity[13:23]),
                               "deviceType": identity[0], "ratedPowerW": identity[1],
                               "protocolVersion": identity[2] / 1000,
                               "displayFirmware": None if identity[23] == 65535 else identity[23] / 1000,
                               "mainFirmware": None if identity[24] == 65535 else identity[24] / 1000,
                               "secondaryFirmware": None if identity[25] == 65535 else identity[25] / 1000,
                               "displayHardware": None if identity[26] == 65535 else identity[26] / 1000,
                               "mainHardware": None if identity[27] == 65535 else identity[27] / 1000,
                               "secondaryHardware": None if identity[28] == 65535 else identity[28] / 1000},
                    "deviceClock": clock, "values": values,
                    "raw": {"0x8F00": identity, "0x6000": raw}}
        except (OSError, ModbusException) as exc:
            raise AcquisitionError(f"Comunicación SAJ: {exc}") from exc
        finally:
            self.client.close()


def connect(path=DB):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("CREATE TABLE IF NOT EXISTS saj_samples (timestamp INTEGER PRIMARY KEY, payload TEXT NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS saj_attempts (timestamp INTEGER PRIMARY KEY, ok INTEGER NOT NULL, error TEXT)")
    if "interval_seconds" not in {row[1] for row in con.execute("PRAGMA table_info(saj_attempts)")}:
        con.execute("ALTER TABLE saj_attempts ADD COLUMN interval_seconds INTEGER NOT NULL DEFAULT 10")
    from .demand import setup
    setup(con)
    con.commit()
    return con


def poll_once(adapter, path=DB, timestamp=None):
    stamp = int(time.time() if timestamp is None else timestamp) // INTERVAL * INTERVAL
    con = connect(path)
    try:
        if con.execute("SELECT 1 FROM saj_attempts WHERE timestamp=?", (stamp,)).fetchone():
            return None, "Intervalo ya registrado"
        try:
            sample = adapter.read(stamp)
            if sample["timestamp"] != stamp or sample["source"] not in ("saj_rs485", "saj_modbus_tcp"):
                raise AcquisitionError("Origen o fecha inesperados")
            payload = json.dumps(sample, allow_nan=False, separators=(",", ":"))
            error = None
        except AcquisitionError as exc:
            sample, error = None, str(exc)
        with con:
            con.execute("INSERT INTO saj_attempts (timestamp,ok,error,interval_seconds) VALUES (?, ?, ?, ?)", (stamp, int(sample is not None), error, INTERVAL))
            if sample:
                con.execute("INSERT INTO saj_samples VALUES (?, ?)", (stamp, payload))
        return sample, error
    finally:
        con.close()


def reader(path):
    # A web read never creates or migrates a database, nor opens the serial device.
    return sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=10)


def enrich(sample):
    # Original frames are retained in historical records; no rewrite needed.
    raw = sample.get("raw", {}).get("0x6000")
    if raw is not None:
        decoded = decode(raw)
        sample["values"].update(decoded)
    identity=sample.get("raw",{}).get("0x8F00")
    if identity and len(identity)==29:
        for key,index in (("secondaryFirmware",25),("displayHardware",26),("mainHardware",27),("secondaryHardware",28)):
            sample["device"][key]=None if identity[index]==65535 else identity[index]/1000
    return sample


def today_energy(sample, now):
    today = datetime.fromtimestamp(now, ZONE).date().isoformat()
    result = {"date": today, "value": None, "sampleAt": None,
              "method": "inverter_daily_counter", "reason": "Sin lectura del día"}
    if sample is None or datetime.fromtimestamp(sample["timestamp"], ZONE).date().isoformat() != today:
        return result
    if not sample.get("deviceClock") or sample["deviceClock"][:10] != today:
        result["reason"] = "La fecha del inversor no coincide con hoy en Bogotá"
        return result
    value = sample["values"].get("daily_energy_kwh")
    if value is None:
        result["reason"] = "Contador diario no disponible"
        return result
    result.update(value=value, sampleAt=sample["timestamp"], reason=None)
    return result


HOURS = (1, 3, 6, 12, 24, 168)


def window(hours, now, start=None, end=None):
    if hours not in HOURS:
        raise ValueError("Periodo inválido")
    if (start is None) != (end is None):
        raise ValueError("Indica inicio y fin del rango")
    a,b = (max(0,now-hours*3600),now) if start is None else (start,end)
    if type(a) is not int or type(b) is not int or not 0 <= a < b <= now or b-a > 7*86400:
        raise ValueError("Rango inválido: máximo siete días y sin fechas futuras")
    return a,b


def connection(state, latest, attempt):
    last_seen = latest["timestamp"] if latest else None
    if state == "stopped":
        return {"state":"collector_stopped", "label":"Captura detenida", "lastSeen":last_seen}
    if state == "no_attempts":
        return {"state":"unknown", "label":"Esperando conexión", "lastSeen":last_seen}
    if state == "error":
        error = (attempt or {}).get("error") or ""
        no_response = "no response" in error.lower() or "sin respuesta" in error.lower()
        return {"state":"offline" if no_response else "error", "label":"Apagado o sin respuesta" if no_response else "Error de conexión", "lastSeen":last_seen}
    status = latest["values"].get("status") if latest else None
    return {"state":"online", "label":{1:"Conectado · En espera",2:"Conectado · Generando",3:"Conectado · Falla reportada"}.get(status,"Conectado"), "lastSeen":last_seen}


MAX_COMPARE = 3
CUMULATIVE = {"status","reconnection_countdown_s",*[f[0] for f in FIELDS if f[2] in ("kWh","h","código","eventos")]}


def dashboard(path=DB, hours=24, variable="ac_power_w", now=None, start=None, end=None, compare=(), meter_variable="grid_power_w", meter_compare=()):
    keys = {f[0] for f in FIELDS}
    if variable not in keys:
        raise ValueError("Variable inválida")
    compare = [c for c in dict.fromkeys(compare) if c != variable]
    if len(compare) > MAX_COMPARE or any(c not in keys for c in compare):
        raise ValueError("Variables de comparación inválidas")
    now = int(time.time() if now is None else now)
    start, end = window(hours, now, start, end)
    result = {"source":"saj_rs485", "interval":INTERVAL, "catalog":CATALOG, "variable":variable,
              "hours":hours, "latest":None, "lastAttempt":None, "state":"no_attempts",
              "sampleCount":0, "success":None, "points":[], "todayEnergy":today_energy(None,now),
              "range":{"start":start,"end":end}, "connection":connection("no_attempts",None,None),
              "comparison":{c: [] for c in compare}}
    from .demand import chart
    result["demand"] = chart(None, start, end, now, meter_variable, meter_compare)
    if not Path(path).exists():
        return result
    con = reader(path)
    try:
        result["demand"] = chart(con, start, end, now, meter_variable, meter_compare)
        has_interval = "interval_seconds" in {row[1] for row in con.execute("PRAGMA table_info(saj_attempts)")}
        cadence_sql = "interval_seconds" if has_interval else "10"
        last = con.execute(f"SELECT timestamp,ok,error,{cadence_sql} FROM saj_attempts ORDER BY timestamp DESC LIMIT 1").fetchone()
        latest = con.execute("SELECT payload FROM saj_samples ORDER BY timestamp DESC LIMIT 1").fetchone()
        count,total = con.execute("SELECT COALESCE(SUM(ok),0),COUNT(*) FROM saj_attempts WHERE timestamp>=? AND timestamp<=?",(start,end)).fetchone()
        result.update(latest=stored_sample(latest[0],enrich) if latest else None, sampleCount=count,
                      success=round(count/total*100,1) if total else None)
        result["source"] = result["latest"]["source"] if result["latest"] else result["source"]
        result["todayEnergy"] = today_energy(result["latest"],now)
        if last:
            cadence = last[3]
            result["lastAttempt"] = {"timestamp":last[0],"ok":bool(last[1]),"error":last[2],"interval":cadence}
            result["state"] = "stopped" if now-last[0]>3*cadence else "active" if last[1] else "error"
        result["connection"] = connection(result["state"],result["latest"],result["lastAttempt"])
        meter = result["demand"]
        if result["state"] == "error" and meter["state"] == "active" and meter["latest"] and not meter["latest"].get("inverterCacheAvailable", True):
            result["connection"] = {"state":"offline", "label":"Inversor sin respuesta · Vatímetro activo", "lastSeen":result["connection"]["lastSeen"]}
        width = max(60,math.ceil((end-start)/(600*60))*60)
        variables = [variable, *compare]
        buckets = {v: {} for v in variables}
        missing = {v: set() for v in variables}
        bad = set()
        for stamp,payload in con.execute("SELECT timestamp,payload FROM saj_samples WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp",(start,end)):
            sample = stored_sample(payload,enrich)
            key = stamp//width*width
            if sample is None:
                # A stored frame the decoder now rejects is a missing sample, not an error.
                for v in variables: missing[v].add(key)
                continue
            values = sample["values"]
            for v in variables:
                value = values.get(v)
                if value is None:
                    missing[v].add(key)
                else:
                    buckets[v].setdefault(key,[]).append(value)
        # Preserve explicit failed reads and missing intervals, including the old 10s history.
        previous = con.execute(f"SELECT timestamp,ok,{cadence_sql} FROM saj_attempts WHERE timestamp<? ORDER BY timestamp DESC LIMIT 1",(start,)).fetchone()
        attempts = list(con.execute(f"SELECT timestamp,ok,{cadence_sql} FROM saj_attempts WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp",(start,end)))
        for stamp,ok,cadence in attempts:
            if not ok: bad.add(stamp//width*width)
            if previous and stamp-previous[0]>max(previous[2],cadence):
                gap_start=max(start,previous[0]+previous[2])
                gap_end=stamp-cadence
                for t in range(gap_start//width*width,gap_end//width*width+1,width):bad.add(t)
            previous=(stamp,ok,cadence)
        if previous:
            # A reading is only missing once its capture has had a full interval to finish
            # (same rule as the meter): the minute being read now is not a gap yet.
            first_due = max(start,previous[0]+previous[2])
            last_due = min(end,now-previous[2])
            if first_due <= last_due:
                for t in range(first_due//width*width,last_due//width*width+1,width):bad.add(t)
        def series(v):
            b, gaps = buckets[v], bad | missing[v]
            return [{"time":t,"value":None if t in gaps or not b.get(t) else b[t][-1] if v in CUMULATIVE else round(sum(b[t])/len(b[t]),6)} for t in range(start//width*width,end//width*width+1,width)]
        result["points"] = series(variable)
        result["comparison"] = {c: series(c) for c in compare}
        result["bucketSeconds"] = width
        return result
    finally:
        con.close()


def export_csv(path=DB, hours=24, start=None, end=None):
    now = int(time.time())
    start,end = window(hours,now,start,end)
    output = io.StringIO()
    writer = csv.writer(output)
    keys = [f[0] for f in FIELDS]
    writer.writerow(["timestamp_utc", "source", "serial", *keys])
    if Path(path).exists():
        con = reader(path)
        try:
            for stamp, payload in con.execute("SELECT timestamp,payload FROM saj_samples WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp", (start, end)):
                sample = stored_sample(payload, enrich)
                if sample is None:
                    continue
                writer.writerow([datetime.fromtimestamp(stamp, timezone.utc).isoformat(), sample["source"], sample["device"]["serial"], *[sample["values"].get(k) for k in keys]])
        finally:
            con.close()
    return output.getvalue()


def raw_records(path=DB, hours=24, start=None, end=None, dataset="all"):
    if dataset not in ("all","inverter","meter"):raise ValueError("Origen inválido")
    a,b=window(hours,int(time.time()),start,end)
    if not Path(path).exists():return
    con=reader(path)
    try:
        from .demand import available
        queries=[]
        if dataset in ("all","inverter"):queries.append("SELECT timestamp,payload FROM saj_samples WHERE timestamp>=? AND timestamp<=?")
        if dataset in ("all","meter") and available(con):queries.append("SELECT timestamp,payload FROM saj_meter_samples WHERE timestamp>=? AND timestamp<=?")
        if queries:
            query=" UNION ALL ".join(queries)+" ORDER BY timestamp"
            for _,payload in con.execute(query,[v for _ in queries for v in (a,b)]):
                yield payload
    finally:con.close()


def main():
    parser = argparse.ArgumentParser(description="SAJ R6 real · solo lectura")
    parser.add_argument("action", choices=("collect", "read", "export", "raw"))
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--dataset",choices=("inverter","meter","all"),default="inverter")
    parser.add_argument("--meter-variable",default="grid_power_w")
    parser.add_argument("--meter-compare",action="append",default=[])
    parser.add_argument("--flows", action="store_true", help="Exportar importación, generación, exportación y demanda")
    parser.add_argument("--hours", type=int, choices=HOURS, default=24)
    parser.add_argument("--variable", default="ac_power_w", choices=[f[0] for f in FIELDS])
    parser.add_argument("--compare", action="append", default=[], choices=[f[0] for f in FIELDS], help="Variable adicional para la gráfica; se puede repetir")
    parser.add_argument("--start",type=int)
    parser.add_argument("--end",type=int)
    args = parser.parse_args()
    if args.action != "collect":
        try: window(args.hours,int(time.time()),args.start,args.end)
        except ValueError as exc: parser.error(str(exc))
    if args.action == "raw":
        for record in raw_records(hours=args.hours,start=args.start,end=args.end,dataset=args.dataset):print(record)
    elif args.action == "read":
        try:
            data=dashboard(hours=args.hours,variable=args.variable,start=args.start,end=args.end,compare=args.compare,meter_variable=args.meter_variable,meter_compare=args.meter_compare)
        except ValueError as exc:parser.error(str(exc))
        print(json.dumps(data,allow_nan=False))
    elif args.action == "export":
        if args.flows or args.dataset == "meter":
            from .demand import export
            a,b = window(args.hours,int(time.time()),args.start,args.end)
            if DB.exists():
                con = reader(DB)
                try: print(export(con,a,b),end="")
                finally: con.close()
            else: print(export(None,a,b),end="")
        else:
            print(export_csv(hours=args.hours, start=args.start, end=args.end), end="")
    else:
        os.umask(0o077)
        try:
            with collector_lock(DB):
                from .demand import SecMeterAdapter, poll_meter
                from . import sec_c
                config = connection_config()
                meter = SecMeterAdapter(config) if config.get("meter") else None
                adapter = SajAdapter(config=config)
                # Una IP fijada por variable de entorno es una elección explícita: no se busca otra.
                watch = sec_c.Watch() if config["transport"] == "tcp" and "UNSUA_SAJ_HOST" not in os.environ else None
                while True:
                    stamp = int(time.time()) // INTERVAL * INTERVAL
                    reading = meter_error = None
                    if meter:
                        reading, meter_error = poll_meter(meter, DB, stamp)
                        print(json.dumps({"timestamp":stamp,"meter_ok":bool(reading),"meter_error":meter_error}),flush=True)
                    sample, error = poll_once(adapter, timestamp=stamp)
                    print(json.dumps({"timestamp": sample["timestamp"] if sample else int(time.time()), "ok": bool(sample), "power_w": sample["values"]["ac_power_w"] if sample else None, "error": error}), flush=True)
                    if args.once:
                        if not sample and not reading:
                            raise SystemExit(1)
                        break
                    if watch and watch.due(([meter_error] if meter else []) + [error]):
                        found = sec_c.find(config, adapter.expected_serial)
                        print(json.dumps({"timestamp": int(time.time()), "sec_c_search": {"from": config["host"], "found": found}}), flush=True)
                        if found:
                            sec_c.save_host(config_path(), found)
                            config = connection_config()
                            meter = SecMeterAdapter(config) if config.get("meter") else None
                            adapter = SajAdapter(config=config)
                    time.sleep(max(.05, INTERVAL - time.time() % INTERVAL))
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
