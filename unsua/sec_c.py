"""Vuelve a encontrar el SEC-C cuando el router le cambia la IP.

Sin reserva en el DHCP, un corte de luz puede darle al SEC-C otra dirección
y el recolector se queda preguntando en la vieja. Tras varios minutos seguidos
sin conexión, se prueba el puerto Modbus TCP en la misma red /24 y se acepta un
equipo solo si pasa la misma validación que la captura: el vatímetro responde
con tensión y frecuencia válidas y, si el inversor contesta, con la serie
validada. Todo es lectura; nunca se escribe en los equipos.
"""
import ipaddress
import json
import os
import socket
import time
from concurrent.futures import ThreadPoolExecutor

from .storage import AcquisitionError

CONNECT_ERRORS = frozenset({
    "No se pudo conectar al SEC-C por Modbus TCP",
    "Sin conexión con el vatímetro a través del SEC-C",
})
FAILURES_BEFORE_SCAN = 3       # minutos seguidos sin conexión
SCAN_COOLDOWN = 15 * 60        # segundos entre búsquedas


def candidates(host):
    """Las demás direcciones de la misma red /24 privada; nada si no es una IP privada."""
    try:
        ip = ipaddress.IPv4Address(host)
    except ValueError:
        return []
    if not ip.is_private or ip.is_loopback:
        return []
    return [str(h) for h in ipaddress.IPv4Network(f"{ip}/24", strict=False).hosts() if h != ip]


def port_open(host, port, timeout=.6):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def validate(config, host, expected_serial):
    from .demand import SecMeterAdapter
    from .saj import IdentityError, SajAdapter
    trial = {**config, "host": host}
    now = int(time.time())
    if trial.get("meter"):
        try:
            SecMeterAdapter(trial).read(now)
        except AcquisitionError:
            return False
    try:
        SajAdapter(config=trial, expected_serial=expected_serial).read(now)
        return True
    except IdentityError:
        return False
    except AcquisitionError:
        # De noche el inversor duerme; con el vatímetro válido es el SEC-C.
        return bool(trial.get("meter"))


def find(config, expected_serial, probe=port_open, check=validate):
    hosts = candidates(config["host"])
    with ThreadPoolExecutor(32) as pool:
        opened = [h for h, ok in zip(hosts, pool.map(lambda h: probe(h, config["port"]), hosts)) if ok]
    return next((h for h in opened if check(config, h, expected_serial)), None)


def save_host(path, host):
    """Cambia solo `host` en la configuración, de forma atómica y con permisos 600."""
    data = json.loads(path.read_text())
    data["host"] = host
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps(data))
    os.replace(tmp, path)


class Watch:
    """Cuenta los minutos seguidos sin conexión y decide cuándo buscar."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.misses = 0
        self.last_scan = None

    def due(self, errors):
        if not errors or any(e not in CONNECT_ERRORS for e in errors):
            self.misses = 0
            return False
        self.misses += 1
        if self.misses < FAILURES_BEFORE_SCAN:
            return False
        now = self.clock()
        if self.last_scan is not None and now - self.last_scan < SCAN_COOLDOWN:
            return False
        self.last_scan = now
        return True
