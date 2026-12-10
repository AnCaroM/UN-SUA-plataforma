"""Estimación aproximada de la próxima factura de EBSA.

Usa solo lo que ya está registrado en Medidor (`medidor.sqlite3`) y lo que midió
el SEC-C. No es lo que cobrará EBSA: es una cuenta con supuestos que se dicen
siempre.

- **Periodo:** empieza en la fecha de lectura de la última factura registrada y
  termina, salvo que se indique otra fecha, 30 días después (liquidación mensual).
- **Consumo ya hecho:** lectura física más reciente menos la lectura con que cerró
  la factura. Si el SEC-C cubrió (95 % o más) el tiempo desde esa lectura, se suma
  lo que importó desde entonces.
- **Consumo por venir:** consumo por día de las lecturas físicas (3 días o más); si
  no hay, la mediana de los días completos del SEC-C. El rango sale de la
  dispersión (cuartiles) de esos días del SEC-C.
- **Valor:** kWh × tarifa de la última factura. Cargos fijos y «otros» se repiten
  igual; contribución y subsidio guardan el mismo porcentaje de la energía. Los
  demás cargos «según el consumo» (por ejemplo, penalizaciones) no se proyectan:
  dependen de reglas de EBSA que UN-SUA no conoce, y se listan aparte.
"""
import argparse
from datetime import date, datetime, timedelta
import json
from pathlib import Path
import statistics
import time

from . import medidor
from .saj import DB as SAJ_DB, ZONE, reader

DIAS_PERIODO = 30
MAX_DIAS_PERIODO = 62
MIN_DIAS_LECTURAS = 3
DIAS_SEC_C = 14
MIN_DIAS_SEC_C = 5
COBERTURA = 0.95
PORCENTUALES = ("contribuc", "subsid")
BASE = "Estimación de UN-SUA con la tarifa y los cargos de la última factura registrada; no es lo que cobrará EBSA."


def _inicio_dia(d):
    return int(datetime.combine(d, datetime.min.time(), ZONE).timestamp())


def _fecha(t):
    return datetime.fromtimestamp(t, ZONE).date().isoformat()


def _num(x, decimales=1):
    """Número con coma decimal y sin ceros sobrantes: 20, 956,86."""
    return f"{round(x, decimales):.{decimales}f}".rstrip("0").rstrip(".").replace(".", ",")


def _no(motivo):
    return {"available": False, "reason": motivo, "base": BASE}


def _dias_sec_c(energy, now):
    """kWh importados por día en los últimos 14 días con cobertura completa del SEC-C."""
    hoy = datetime.fromtimestamp(now, ZONE).date()
    dias = []
    for i in range(DIAS_SEC_C, 0, -1):
        d = hoy - timedelta(days=i)
        m = energy.between(_inicio_dia(d), _inicio_dia(d + timedelta(days=1)))
        if m["complete"] and m["importKwh"] is not None and (m["coverage"] or 0) >= COBERTURA:
            dias.append((d.isoformat(), m["importKwh"]))
    return dias


def _cuartiles(valores):
    q = statistics.quantiles(valores, n=4, method="inclusive")
    return q[0], q[1], q[2]


def estimar(path=None, saj_path=None, now=None, fecha_lectura=None):
    path = Path(medidor.DB if path is None else path)
    saj_path = Path(SAJ_DB if saj_path is None else saj_path)
    now = int(time.time() if now is None else now)
    if not path.exists():
        return _no("No hay facturas registradas en Medidor › Facturas.")
    con = medidor.connect(path)
    saj = reader(saj_path) if saj_path.exists() else None
    try:
        energy = medidor.Energy(con, saj, now)
        row = con.execute("""SELECT id,desde,hasta,lectura_anterior,lectura_actual,consumo_kwh,exportacion_kwh,tarifa_kwh,cargos,valor_excedentes,total,nota,registrada,actualizada
                             FROM facturas ORDER BY hasta DESC, id DESC LIMIT 1""").fetchone()
        if not row:
            return _no("No hay facturas registradas en Medidor › Facturas.")
        ultima = medidor._bill(row, energy, now)
        cierre = date.fromisoformat(ultima["hasta"])
        if fecha_lectura:
            try:
                fin_dia = date.fromisoformat(str(fecha_lectura)[:10])
            except ValueError:
                raise ValueError("La fecha de lectura debe ser una fecha ISO (AAAA-MM-DD)")
            if not cierre < fin_dia <= cierre + timedelta(days=MAX_DIAS_PERIODO):
                raise ValueError(f"La fecha de lectura debe ir después del {cierre.isoformat()} y como mucho {MAX_DIAS_PERIODO} días después")
            fecha_supuesta = False
        else:
            fin_dia = cierre + timedelta(days=DIAS_PERIODO)
            fecha_supuesta = True
        hoy = datetime.fromtimestamp(now, ZONE).date()
        if fin_dia <= hoy:
            return _no(f"El periodo que sigue a la última factura ({ultima['hasta']}) ya habría cerrado el {fin_dia.isoformat()}. Registra la factura nueva en Medidor › Facturas.")

        meter = medidor.active_meter(con)
        lecturas = [] if not meter else [dict(zip(("timestamp", "importacion_kwh"), r)) for r in
                                         con.execute("SELECT timestamp,importacion_kwh FROM lecturas WHERE medidor_id=? ORDER BY timestamp", (meter["id"],))]
        # El periodo empieza con la lectura de cierre: la lectura física de ese día si la hay; si no, el mediodía.
        del_cierre = [x for x in lecturas if _fecha(x["timestamp"]) == ultima["hasta"]]
        inicio = del_cierre[0]["timestamp"] if del_cierre else _inicio_dia(cierre) + 12 * 3600
        fin = _inicio_dia(fin_dia) + 12 * 3600

        conocido, hasta, fuente = 0.0, inicio, None
        posteriores = [x for x in lecturas if x["timestamp"] > inicio]
        if ultima["lectura_actual"] is not None and posteriores:
            ult = posteriores[-1]
            avance = ult["importacion_kwh"] - ultima["lectura_actual"]
            if avance >= 0:
                conocido, hasta, fuente = avance, ult["timestamp"], "medidor físico"
        tasa_fisica = None
        if fuente and (hasta - inicio) / 86400 >= MIN_DIAS_LECTURAS:
            tasa_fisica = conocido / ((hasta - inicio) / 86400)
        if fuente:
            # Lo que importó desde la última lectura física, si el SEC-C lo cubrió.
            m = energy.between(hasta, now)
            if m["complete"] and m["importKwh"] is not None and (m["coverage"] or 0) >= COBERTURA and now > hasta:
                conocido += m["importKwh"]
                hasta, fuente = now, "medidor físico y SEC-C"

        dias = _dias_sec_c(energy, now)
        valores = [v for _, v in dias]
        q = _cuartiles(valores) if len(valores) >= MIN_DIAS_SEC_C else None
        if tasa_fisica is not None:
            tasa, tasa_de = tasa_fisica, "lecturas del medidor físico"
        elif q:
            tasa, tasa_de = q[1], f"mediana de {len(valores)} días completos del SEC-C"
        else:
            return _no("Faltan datos de consumo: registra lecturas del medidor físico con 3 días o más de diferencia, "
                       "o espera a que el SEC-C complete 5 días sin huecos.")

        restante = max(0.0, (fin - hasta) / 86400)
        kwh = conocido + tasa * restante
        rango_kwh = None
        if q and q[1] > 0:
            rango_kwh = [conocido + tasa * q[0] / q[1] * restante, conocido + tasa * q[2] / q[1] * restante]

        tarifa = ultima["tarifa_kwh"]
        energia_ultima = ultima["calculo"]["energia"]

        def valorar(k):
            energia = k * tarifa
            cargos, no_incluidos = [], []
            for c in ultima["cargos"]:
                nombre = c["concepto"].lower()
                if c["tipo"] in ("fijo", "otro"):
                    cargos.append({"concepto": c["concepto"], "valor": c["valor"], "como": "igual que la última factura"})
                elif any(p in nombre for p in PORCENTUALES) and energia_ultima:
                    pct = c["valor"] / energia_ultima
                    cargos.append({"concepto": c["concepto"], "valor": round(pct * energia), "porcentaje": round(pct, 4),
                                   "como": f"{_num(pct * 100)} % de la energía, como en la última factura"})
                else:
                    no_incluidos.append({"concepto": c["concepto"], "valor_ultima_factura": c["valor"],
                                         "motivo": "Depende de reglas de EBSA que UN-SUA no conoce; no se proyecta."})
            sin_desglose = ultima["calculo"]["sinExplicar"]
            if sin_desglose > 1:
                cargos.append({"concepto": "Cobros sin desglosar en la factura registrada", "valor": round(sin_desglose),
                               "como": "igual que la última factura (total menos energía y cargos registrados)"})
            total = energia + sum(c["valor"] for c in cargos)
            return round(energia), cargos, no_incluidos, round(total)

        energia, cargos, no_incluidos, total = valorar(kwh)
        rango_total = None if rango_kwh is None else [valorar(k)[3] for k in rango_kwh]
        extra = sum(c["valor_ultima_factura"] for c in no_incluidos)
        supuestos = [
            f"Tarifa de la última factura ({_num(tarifa, 2)} $/kWh); EBSA la cambia cada mes.",
            ("Fecha de lectura supuesta: " if fecha_supuesta else "Fecha de lectura indicada: ") + f"{fin_dia.isoformat()} ({(fin_dia - cierre).days} días de periodo).",
            f"Consumo por venir: {_num(tasa)} kWh/día según {tasa_de}.",
        ]
        if rango_kwh is None:
            supuestos.append("Sin rango: el SEC-C no tiene 5 días completos recientes para medir la variación diaria.")
        if ultima["valor_excedentes"]:
            supuestos.append("No descuenta excedentes: la última factura reconoció un valor por exportación que aquí no se proyecta.")
        return {
            "available": True, "base": BASE,
            "periodo": {"desde": ultima["hasta"], "lectura": fin_dia.isoformat(), "fecha_lectura_supuesta": fecha_supuesta,
                        "dias": (fin_dia - cierre).days, "dias_transcurridos": round((now - inicio) / 86400, 1)},
            "consumo": {"conocido_kwh": round(conocido, 1), "conocido_hasta": datetime.fromtimestamp(hasta, ZONE).isoformat(),
                        "fuente_conocido": fuente, "kwh_dia": round(tasa, 1), "kwh_dia_fuente": tasa_de,
                        "dias_sec_c": len(valores), "proyectado_kwh": round(kwh), "rango_kwh": None if rango_kwh is None else [round(x) for x in rango_kwh]},
            "valor": {"energia": energia, "cargos": cargos, "total": total, "rango_total": rango_total,
                      # Lo que suma o resta cada día que EBSA lea antes o después de la fecha supuesta.
                      "por_dia_de_mas": round(tasa * tarifa * (1 + sum(c.get("porcentaje", 0) for c in cargos)))},
            "no_incluidos": no_incluidos,
            "total_si_se_repiten": round(total + extra) if no_incluidos else None,
            "ultima_factura": {"desde": ultima["desde"], "hasta": ultima["hasta"], "consumo_kwh": ultima["consumo_kwh"], "total": ultima["total"]},
            "supuestos": supuestos,
        }
    finally:
        con.close()
        if saj is not None:
            saj.close()


def main():
    parser = argparse.ArgumentParser(description="Estimación de la próxima factura de EBSA")
    parser.add_argument("--fecha-lectura")
    args = parser.parse_args()
    print(json.dumps(estimar(fecha_lectura=args.fecha_lectura), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
