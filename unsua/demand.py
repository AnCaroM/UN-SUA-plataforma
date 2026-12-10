"""Read-only SEC-C V4.2 / V1.056 power snapshot, verified on this installation.

The SEC-C is the only RS485 master. We read its TCP cache (FC03), never the
meter's bus or anti-backflow control registers. Inverter and meter capture are
independent: a sleeping R6 must not stop overnight demand measurements.
"""
import csv
from datetime import datetime, timezone
import io
import json
import math
import time

from .storage import AcquisitionError, stored_sample

PROFILE = "sec-c-v1"
SOURCE = "saj_sec_c_meter_tcp"
BASE, COUNT = 0x848A, 44
KEYS = ("import_power_w", "generation_power_w", "export_power_w", "demand_power_w")
LABELS = ("Importación", "Generación", "Exportación", "Demanda")


CATALOG = [
    {"key":k,"label":label,"unit":"W","register":register,"group":"Intercambio total","aggregation":"mean"}
    for k,label,register in (
        ("import_power_w","Importación neta","Calculado: parte positiva de la red"),
        ("generation_power_w","Generación AC comunicada por SEC-C","0x848D"),
        ("export_power_w","Exportación neta","Calculado: parte negativa de la red"),
        ("demand_power_w","Demanda del hogar","Calculado: generación + red"),
        ("grid_power_w","Potencia de red con signo","0x8496"),
        ("reported_load_power_w","Demanda comunicada por SEC-C","0x8493"))
]
for phase,base in enumerate((0x849E,0x84A6,0x84AE),1):
    for suffix,label,unit,offset in (
        ("voltage_v","Tensión fase–neutro","V",0),
        ("current_a","Corriente reportada","A",1),
        ("frequency_hz","Frecuencia","Hz",2),
        ("power_w","Potencia activa con signo","W",3),
        ("apparent_power_va","Potencia aparente","VA",5),
        ("power_factor","Factor de potencia","",7)):
        CATALOG.append({"key":f"meter_l{phase}_{suffix}","label":f"L{phase} · {label}","unit":unit,
                        "register":f"0x{base+offset:04X}","group":f"Vatímetro · L{phase}","aggregation":"mean"})
FIELD_KEYS = tuple(f['key'] for f in CATALOG)
UNAVAILABLE = [
    {"label":"Contadores de energía importada y exportada (kWh)","reason":"Sin registros compatibles validados a través del SEC-C V1.056. No se sustituyen por estimaciones."},
    {"label":"Potencia reactiva del vatímetro","reason":"El bloque general devuelve ceros que no se han confirmado como mediciones de este modelo."},
    {"label":"Demanda máxima almacenada y armónicos del vatímetro","reason":"No están expuestos por el mapa validado del SEC-C."},
]


def decode_power(words):
    if len(words) != COUNT or any(type(v) is not int or not 0 <= v <= 65535 for v in words):
        raise AcquisitionError("Bloque de potencia SEC-C incompleto o inválido")
    def u32(address):
        i = address - BASE
        return (words[i] << 16) | words[i+1]
    def s32(address):
        v = u32(address)
        if v == 0x80000000:
            raise AcquisitionError("Potencia SEC-C no disponible")
        return v - 0x100000000 if v & 0x80000000 else v
    generation, grid, reported_load = s32(0x848D), s32(0x8496), s32(0x8493)
    # SEC-C clears the R6 cache when it sleeps: mode, rating and output are zero.
    # This is a gateway-reported zero, not an invented zero for a failed R6 read.
    rating = u32(0x848B)
    if rating != 10000 and not (rating == 0 and words[0] == 0 and generation == 0):
        raise AcquisitionError("Potencia nominal SEC-C distinta de la instalación validada")
    phases = []
    for base in (0x849E, 0x84A6, 0x84AE):
        v = words[base-BASE] / 10
        f = words[base-BASE+2] / 100
        # Validated LV installation: reject disconnected/unsupported meter frames.
        if not 80 <= v <= 160 or not 45 <= f <= 65:
            raise AcquisitionError("Vatímetro SEC-C sin tensión/frecuencia válida")
        phase = len(phases)+1
        power = s32(base+3)
        def optional_i16(offset,scale):
            raw = words[base-BASE+offset]
            if raw == 0x8000: return None
            return round((raw-65536 if raw & 0x8000 else raw)*scale,6)
        # This DTSU666/SEC-C variant uses 0.01 A, not the generic workbook's 0.1 A.
        # Scale verified against S ≈ V·|I| and |P| ≈ S·|PF| on captured frames.
        current = optional_i16(1,.01)
        apparent_raw = u32(base+5)
        apparent = None if apparent_raw==0xFFFFFFFF else apparent_raw
        pf = optional_i16(7,.001)
        optional = {"current_a":current,"apparent_power_va":apparent,"power_factor":pf}
        if current is not None and abs(current)>100:
            optional["current_a"]=None
        if pf is not None and abs(pf)>1:
            optional["power_factor"]=None
        if apparent is not None and not abs(power)<=apparent+max(10,apparent*.03):
            optional["apparent_power_va"]=None
        if current is not None and apparent is not None and abs(v*abs(current)-apparent)>max(10,apparent*.05):
            optional["current_a"]=None
        if pf is not None and apparent is not None and abs(abs(power)-abs(pf)*apparent)>max(10,apparent*.05):
            optional["power_factor"]=None
        phases.append({"voltage_v":v,"frequency_hz":f,"power_w":power,**optional})
    tolerance = max(10, sum(abs(p['power_w']) for p in phases) * .02)
    if abs(grid - sum(p['power_w'] for p in phases)) > tolerance:
        raise AcquisitionError("La potencia total del vatímetro no coincide con sus fases")
    if abs(grid) > 75000 or not 0 <= generation <= 11000:
        raise AcquisitionError("Potencia SEC-C fuera del rango validado")
    # Positive grid power is import, verified at night against the import counter.
    # Split each sample BEFORE averaging so a bucket can contain both directions.
    demand = generation + grid
    if demand < 0 or abs(reported_load - demand) > max(10, abs(demand) * .02):
        raise AcquisitionError("Balance de potencia SEC-C incoherente")
    values = {"import_power_w": max(grid, 0), "generation_power_w": generation,
            "export_power_w": max(-grid, 0), "demand_power_w": demand,
            "grid_power_w": grid, "reported_load_power_w": reported_load,
            "phases": phases}
    for phase,readings in enumerate(phases,1):
        for suffix,value in readings.items():values[f"meter_l{phase}_{suffix}"]=value
    return values


def enrich(sample):
    # Decode the actual retained frames; no historical rows are rewritten.
    raw = sample.get('raw',{}).get('0x848A')
    if raw is not None:sample['values'].update(decode_power(raw))
    return sample


class SecMeterAdapter:
    def __init__(self, config, client=None):
        if config.get("transport") != "tcp" or config.get("meter") != PROFILE:
            raise AcquisitionError("La lectura del vatímetro requiere el perfil SEC-C validado")
        if client is None:
            from pymodbus.client import ModbusTcpClient
            client = ModbusTcpClient(config['host'], port=config['port'], timeout=4, retries=0)
        self.client = client

    def read(self, timestamp):
        from pymodbus.exceptions import ModbusException
        try:
            if not self.client.connect():
                raise AcquisitionError("Sin conexión con el vatímetro a través del SEC-C")
            r = self.client.read_holding_registers(BASE, count=COUNT, device_id=1)
            if r.isError():
                raise AcquisitionError(f"Vatímetro SEC-C: {r}")
            words = r.registers
            values = decode_power(words)
            return {"timestamp": timestamp, "receivedAt": int(time.time()), "source": SOURCE,
                    "map": PROFILE, "inverterCacheAvailable": bool((words[1] << 16) | words[2]), "values": values, "raw": {"0x848A": words},
                    "method": "SEC-C snapshot; demand = generation + signed grid; import-positive"}
        except (OSError, ModbusException) as exc:
            raise AcquisitionError(f"Comunicación del vatímetro: {exc}") from exc
        finally:
            self.client.close()


def setup(con):
    con.execute("CREATE TABLE IF NOT EXISTS saj_meter_samples (timestamp INTEGER PRIMARY KEY,payload TEXT NOT NULL)")
    con.execute("CREATE TABLE IF NOT EXISTS saj_meter_attempts (timestamp INTEGER PRIMARY KEY,ok INTEGER NOT NULL,error TEXT)")


def poll_meter(adapter, path, timestamp):
    from .saj import connect, INTERVAL
    stamp = int(timestamp) // INTERVAL * INTERVAL
    con = connect(path)
    try:
        if con.execute("SELECT 1 FROM saj_meter_attempts WHERE timestamp=?", (stamp,)).fetchone():
            return None, "Intervalo ya registrado"
        try:
            sample = adapter.read(stamp)
            if sample['source'] != SOURCE or sample['timestamp'] != stamp:
                raise AcquisitionError("Origen del vatímetro inesperado")
            payload = json.dumps(sample, allow_nan=False, separators=(',', ':'))
            error = None
        except AcquisitionError as exc:
            sample, error = None, str(exc)
        with con:
            con.execute("INSERT INTO saj_meter_attempts VALUES (?,?,?)", (stamp, int(sample is not None), error))
            if sample:
                con.execute("INSERT INTO saj_meter_samples VALUES (?,?)", (stamp, payload))
        return sample, error
    finally:
        con.close()


def available(con):
    return bool(con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='saj_meter_samples'").fetchone())


def chart(con, start, end, now, variable="grid_power_w", compare=()):
    if variable not in FIELD_KEYS:raise ValueError("Medición del vatímetro inválida")
    compare=[c for c in dict.fromkeys(compare) if c!=variable]
    if len(compare)>3 or any(c not in FIELD_KEYS for c in compare):raise ValueError("Comparación del vatímetro inválida")
    variables=tuple(dict.fromkeys((*KEYS,variable,*compare)))
    width = max(60, math.ceil((end-start)/(600*60))*60)
    points = {k: [] for k in variables}
    result = {"state": "no_attempts", "latest": None, "lastAttempt": None,
              "source": SOURCE, "sampleCount": 0, "bucketSeconds": width, "series": points,"catalog":CATALOG,"variable":variable,"unavailable":UNAVAILABLE, "range":{"start":start,"end":end}}
    if con is None or not available(con):
        return result
    last = con.execute("SELECT timestamp,ok,error FROM saj_meter_attempts ORDER BY timestamp DESC LIMIT 1").fetchone()
    latest = con.execute("SELECT payload FROM saj_meter_samples ORDER BY timestamp DESC LIMIT 1").fetchone()
    result['latest'] = stored_sample(latest[0],enrich) if latest else None
    if last:
        result['lastAttempt'] = {"timestamp": last[0], "ok": bool(last[1]), "error": last[2]}
        result['state'] = 'stopped' if now-last[0]>180 else 'active' if last[1] else 'error'
    buckets, gaps = {}, set()
    for stamp, payload in con.execute("SELECT timestamp,payload FROM saj_meter_samples WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp", (start,end)):
        sample = stored_sample(payload,enrich)
        if sample is None:
            # A stored frame the decoder now rejects leaves its bucket empty, not an error.
            gaps.add(stamp//width*width)
            continue
        buckets.setdefault(stamp//width*width, []).append(sample['values'])
        result['sampleCount'] += 1
    # A failed/missed minute invalidates its aggregate, rather than hiding a gap.
    attempts = dict(con.execute("SELECT timestamp,ok FROM saj_meter_attempts WHERE timestamp>=? AND timestamp<=?", (start//60*60,end)))
    for stamp in range(start//60*60, end//60*60+1, 60):
        # The current minute isn't missing until its capture has had time to finish.
        if not attempts.get(stamp) and stamp+60 <= now:
            gaps.add(stamp//width*width)
        elif stamp in attempts and not attempts[stamp]:
            gaps.add(stamp//width*width)
    for stamp in range(start//width*width, end//width*width+1, width):
        values = buckets.get(stamp)
        for k in variables:
            value = None if stamp in gaps or not values or any(v.get(k) is None for v in values) else round(sum(v[k] for v in values)/len(values),6)
            points[k].append({"time":stamp,"value":value})
    return result


def export(con, start, end):
    output = io.StringIO()
    writer = csv.writer(output)
    keys=(*KEYS,'grid_power_w',*[k for k in FIELD_KEYS if k not in (*KEYS,'grid_power_w')])
    writer.writerow(['timestamp_utc','source',*keys])
    if con is not None and available(con):
        for stamp, payload in con.execute("SELECT timestamp,payload FROM saj_meter_samples WHERE timestamp>=? AND timestamp<=? ORDER BY timestamp", (start,end)):
            sample = stored_sample(payload,enrich)
            if sample is None:continue
            writer.writerow([datetime.fromtimestamp(stamp,timezone.utc).isoformat(),sample['source'],*[sample['values'].get(k) for k in keys]])
    return output.getvalue()
