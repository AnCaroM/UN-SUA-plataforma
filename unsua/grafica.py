"""Gráfica a la medida con datos ya consultados en el mismo turno.

El modelo solo dice de qué consulta, qué lista y qué campos; las cifras se copian
del resultado sin cambios, así no puede inventar números.
"""
MAX_FILAS = 500
MAX_SERIES = 4
TIPOS = ("bar", "line")


def _es_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _tomar(obj, ruta):
    for parte in ruta.split(".") if ruta else []:
        if not isinstance(obj, dict) or parte not in obj:
            return None, False
        obj = obj[parte]
    return obj, True


def _campos(fila, prefijo="", nivel=0):
    """Campos de una fila: los numéricos se pueden graficar; cualquiera sirve de eje x."""
    out = []
    for k, v in fila.items():
        ruta = f"{prefijo}{k}"
        if isinstance(v, dict) and nivel < 2:
            out += _campos(v, ruta + ".", nivel + 1)
        elif not isinstance(v, (list, dict)):
            out.append(ruta)
    return out


def _union(filas):
    """Campos de las primeras filas: en la primera puede faltar un objeto anidado."""
    vistos = {}
    for f in filas[:10]:
        for c in _campos(f):
            vistos.setdefault(c, None)
    return list(vistos)


def _listas(obj, prefijo="", nivel=0):
    """Listas de objetos dentro de un resultado, con sus campos."""
    out = {}
    if isinstance(obj, list) and obj and all(isinstance(x, dict) for x in obj):
        out[prefijo.rstrip(".") or "(el resultado)"] = _union(obj)
    elif isinstance(obj, dict) and nivel < 3:
        for k, v in obj.items():
            out.update(_listas(v, f"{prefijo}{k}.", nivel + 1))
    return out


def _ayuda(resultado):
    listas = _listas(resultado)
    if not listas:
        return "Ese resultado no tiene listas que se puedan graficar."
    return "Listas disponibles: " + "; ".join(f"{k} (campos: {', '.join(v[:25])})" for k, v in listas.items())


def construir(resultados, fuente, filas, x, series, tipo="bar", titulo="", unidad="", nombres=None):
    """resultados: [(herramienta, resultado), ...] del turno, en orden."""
    validos = [r for n, r in resultados if n == fuente and isinstance(r, dict) and "error" not in r and r.get("available") is not False]
    if not validos:
        hechas = sorted({n for n, _ in resultados if n != "make_chart"})
        raise ValueError(f"Primero consulta {fuente} en este turno. Consultas hechas: {', '.join(hechas) or 'ninguna'}.")
    resultado = validos[-1]
    lista, ok = _tomar(resultado, filas)
    if not ok or not isinstance(lista, list) or not all(isinstance(f, dict) for f in lista):
        raise ValueError(f"«{filas}» no es una lista de {fuente}. {_ayuda(resultado)}")
    if not lista:
        raise ValueError(f"La lista «{filas}» de {fuente} está vacía: no hay nada que graficar.")
    if tipo not in TIPOS:
        raise ValueError("tipo debe ser bar o line")
    series = [s for s in (series or []) if s]
    if not 1 <= len(series) <= MAX_SERIES:
        raise ValueError(f"Indica entre 1 y {MAX_SERIES} campos en series")
    nombres = list(nombres or [])
    campos = _union(lista)
    for c in [x, *series]:
        if not any(_tomar(f, c)[1] for f in lista):
            raise ValueError(f"«{c}» no es un campo de {filas}. Campos: {', '.join(campos[:40])}")
    datos = []
    for f in lista[:MAX_FILAS]:
        vx, _ = _tomar(f, x)
        if vx is None or isinstance(vx, (dict, list)):
            continue
        fila = {"x": vx}
        for i, c in enumerate(series):
            v, _ = _tomar(f, c)
            if v is not None and not _es_num(v):
                raise ValueError(f"«{c}» no es numérico (vale {v!r}); elige un campo con cifras.")
            fila[f"s{i}"] = v
        datos.append(fila)
    if not any(_es_num(d[f"s{i}"]) for d in datos for i in range(len(series))):
        raise ValueError("Esos campos no tienen cifras en ninguna fila.")
    return {"available": True, "titulo": str(titulo or "")[:80], "tipo": tipo, "unidad": str(unidad or "")[:20],
            "fuente": fuente, "filas": filas, "x": x,
            "series": [{"clave": f"s{i}", "campo": c, "nombre": str(nombres[i])[:40] if i < len(nombres) and nombres[i] else c} for i, c in enumerate(series)],
            "datos": datos, "recortada": len(lista) > MAX_FILAS,
            "nota": f"Las cifras se copiaron sin cambios del resultado de {fuente}; el panel dibuja la gráfica."}
