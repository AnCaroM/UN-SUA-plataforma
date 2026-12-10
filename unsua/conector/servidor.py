"""Servidor MCP de UN-SUA: registra las herramientas y arma la app HTTP."""
import functools
import json
from typing import Annotated, Any, Literal

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict, Field, create_model

from .. import facturas
from . import acciones, consultas
from .acceso import CABECERA

INSTRUCCIONES = """UN-SUA monitorea la planta fotovoltaica de Casablanca (Tunja, Boyacá): inversor SAJ, vatímetro SEC-C, medidor de EBSA y sus facturas.
- Todo es dato real guardado por UN-SUA; cita fuente, periodo, unidades y cobertura. Las horas son de Bogotá.
- Para saber qué hay, empieza por info_sistema.
- Las alertas son reglas explicables, no diagnósticos eléctricos. La factura estimada es una estimación con supuestos, no lo que cobrará EBSA.
- Antes de registrar, corregir o borrar algo, muestra al usuario exactamente qué vas a guardar y espera su confirmación. Con una foto o PDF de una factura, usa primero revisar_factura_ebsa.
- Ninguna herramienta controla equipos."""

# Marcas para Claude: las de lectura corren sin confirmar; las que cambian o borran piden confirmación.
LECTURA = {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}
REGISTRO = {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}
CAMBIO = {"readOnlyHint": False, "destructiveHint": True, "idempotentHint": False, "openWorldHint": False}

Fecha = Annotated[str, Field(description="Fecha (AAAA-MM-DD) o fecha y hora ISO (AAAA-MM-DDTHH:MM) en hora de Bogotá")]
Dia = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$", description="AAAA-MM-DD")]
Numero = int | float


# ── Esquemas de entrada ────────────────────────────────────────────────────

class _Estricto(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Linea(_Estricto):
    concepto: str
    valor: Numero


class MesKwh(_Estricto):
    mes: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    kwh: Numero


class Historico(_Estricto):
    meses: list[MesKwh] | None = Field(None, max_length=12)
    promedio: Numero | None = None


_TIPOS = {
    "t": (str | None, "texto"),
    "n": (Numero | None, "número"),
    "d": (Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")] | None, "AAAA-MM-DD"),
    "m": (Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")] | None, "AAAA-MM"),
    "h": (str | None, "AAAA-MM-DDTHH:MM"),
    "l": (list[Linea] | None, "líneas {concepto, valor}"),
}
_DESCRIPCIONES = {
    "mes": "Mes de servicio facturado (obligatorio)", "desde": "Inicio del periodo (obligatorio)", "hasta": "Fin del periodo (obligatorio)",
    "totalPagar": "Total a pagar en pesos (obligatorio)", "detalle": "Conceptos facturados (valor de la energía, contribución, penalizaciones…)",
    "externos": "Cobros de terceros (alumbrado público, aseo…)", "cartera": "Saldos anteriores, intereses",
    "activa": "Energía activa: lecturas anterior y actual del medidor, factor, consumo del mes (kWh). Obligatorio consumoMes o totalConsumo",
    "liquidacion": "valorUnitario = tarifa $/kWh; porcentaje = contribución (+) o subsidio; valorVenta = valor de la energía",
    "cu": "Componentes del costo unitario CU ($/kWh)", "historico": "Consumo de los meses anteriores que trae la factura",
    "cliente": "Datos del cliente tal como aparecen en la factura", "nota": "Nota libre (hasta 2.000 caracteres)",
}


def _campo(tipo, nombre):
    t, desc = _TIPOS[tipo]
    return (t, Field(None, description=_DESCRIPCIONES.get(nombre, desc)))


def _modelo_ebsa():
    grupos = {g: create_model(f"Ebsa_{g}", __base__=_Estricto, **{k: _campo(t, k) for k, t in campos.items()})
              for g, campos in facturas.GROUPS.items()}
    campos = {k: _campo(t, k) for k, t in facturas.FIELDS.items()}
    campos.update({g: (m | None, Field(None, description=_DESCRIPCIONES.get(g, g))) for g, m in grupos.items()})
    campos["historico"] = (Historico | None, Field(None, description=_DESCRIPCIONES["historico"]))
    return create_model("FacturaEBSA", __base__=_Estricto, **campos)


FacturaEBSA = _modelo_ebsa()


class Cargo(_Estricto):
    concepto: Annotated[str, Field(min_length=1, max_length=80)]
    tipo: Literal["fijo", "variable", "otro"] = Field(description="fijo: no depende del consumo; variable: según el consumo (contribución, subsidio, penalización); otro: alumbrado, aseo, intereses…")
    valor: Numero


class FacturaMedidor(_Estricto):
    desde: Dia
    hasta: Dia
    consumo_kwh: Numero = Field(description="kWh facturados")
    tarifa_kwh: Numero = Field(description="Tarifa en $/kWh")
    total: Numero = Field(description="Total en pesos")
    cargos: list[Cargo] = Field(default_factory=list, max_length=30)
    lectura_anterior: Numero | None = None
    lectura_actual: Numero | None = None
    exportacion_kwh: Numero | None = None
    valor_excedentes: Numero | None = Field(None, description="Valor reconocido por excedentes, si la factura lo trae")
    nota: str = Field("", max_length=500)


class CambiosFacturaMedidor(_Estricto):
    desde: Dia | None = None
    hasta: Dia | None = None
    consumo_kwh: Numero | None = None
    tarifa_kwh: Numero | None = None
    total: Numero | None = None
    cargos: list[Cargo] | None = Field(None, max_length=30)
    lectura_anterior: Numero | None = None
    lectura_actual: Numero | None = None
    exportacion_kwh: Numero | None = None
    valor_excedentes: Numero | None = None
    nota: str | None = Field(None, max_length=500)


# ── Servidor ───────────────────────────────────────────────────────────────

def _correo(ctx, stdio):
    if stdio:
        return "local"
    h = ctx.headers if ctx is not None else None
    return (h or {}).get(CABECERA)


def crear(config, stdio=False):
    servidor = MCPServer("UN-SUA", title="UN-SUA · planta fotovoltaica", instructions=INSTRUCCIONES, version="1.0")

    def herramienta(nombre, titulo, anotaciones, descripcion):
        def decorar(fn):
            @functools.wraps(fn)
            def envoltura(*args, **kwargs):
                try:
                    r = fn(*args, **kwargs)
                except consultas.Error as e:
                    raise ToolError(str(e))
                n = len(json.dumps(r, ensure_ascii=False, default=str))
                if n > config.max_caracteres:
                    raise ToolError(f"El resultado es demasiado grande ({n} caracteres). Acota el periodo, usa una resolución menor o un límite más bajo.")
                return r
            servidor.tool(name=nombre, title=titulo, description=descripcion, annotations=ToolAnnotations(title=titulo, **anotaciones))(envoltura)
            return fn
        return decorar

    ahora = consultas.ahora

    # ── Consulta ──
    @herramienta("info_sistema", "Información del sistema", LECTURA,
                 "Qué hay en UN-SUA: equipos, desde cuándo hay datos, variables con su clave y unidad, módulos y límites. Úsala primero.")
    def info_sistema() -> dict[str, Any]:
        return consultas.info_sistema(config, ahora())

    @herramienta("estado_actual", "Estado actual", LECTURA,
                 "Última lectura del inversor (potencia, energía de hoy, temperaturas, estado) y del vatímetro (red, generación, demanda), con su antigüedad.")
    def estado_actual() -> dict[str, Any]:
        return consultas.estado_actual(config, ahora())

    @herramienta("estado_captura", "Estado de la captura", LECTURA,
                 "Si la captura de datos funciona: último intento y último éxito del inversor y del vatímetro, porcentaje de lecturas logradas en 24 h y 7 días.")
    def estado_captura() -> dict[str, Any]:
        return consultas.estado_captura(config, ahora())

    @herramienta("historico", "Histórico de una variable", LECTURA,
                 "Serie y resumen (mín., máx., media) de una variable del inversor o del vatímetro (claves en info_sistema). "
                 "Por defecto las últimas 24 h; máximo 30 días; hasta 500 puntos. resolucion: raw (cada minuto), 5min o day.")
    def historico(variable: str, desde: Fecha = "", hasta: Fecha = "", resolucion: Literal["raw", "5min", "day"] = "5min") -> dict[str, Any]:
        return consultas.historico(config, ahora(), variable, desde, hasta, resolucion)

    @herramienta("energia_generada", "Energía generada", LECTURA,
                 "kWh generados por el inversor (contador diario), por día, semana o mes. «desde» debe ser una medianoche; por defecto, hoy. Máximo 30 días.")
    def energia_generada(desde: Fecha = "", hasta: Fecha = "", agrupacion: Literal["dia", "semana", "mes"] = "dia") -> dict[str, Any]:
        return consultas.energia_generada(config, ahora(), desde, hasta, agrupacion)

    @herramienta("comparar_periodos", "Comparar dos periodos", LECTURA,
                 "Compara una variable (media) o la energía generada («energy», suma de kWh) entre dos periodos de hasta 30 días.")
    def comparar_periodos(variable: str, desde_a: Fecha, hasta_a: Fecha, desde_b: Fecha, hasta_b: Fecha) -> dict[str, Any]:
        return consultas.comparar_periodos(config, ahora(), variable, desde_a, hasta_a, desde_b, hasta_b)

    @herramienta("balance_energia", "Balance de energía", LECTURA,
                 "kWh importados de la red, exportados, generados, autoconsumidos y demandados por la casa en un periodo (vatímetro SEC-C), con cobertura. "
                 "Por defecto las últimas 24 h; máximo 30 días; por_dia=true lo desglosa.")
    def balance_energia(desde: Fecha = "", hasta: Fecha = "", por_dia: bool = False) -> dict[str, Any]:
        return consultas.balance_energia(config, ahora(), desde, hasta, por_dia)

    @herramienta("alertas", "Alertas del detector", LECTURA,
                 "Hallazgos del detector de anomalías (fallas del inversor, tensión y frecuencia de la red, lecturas sin guardar, strings, producción "
                 "frente a la radiación, consumo de base…) con su base y el estado de cada regla. Por defecto los últimos 7 días; máximo 30.")
    def alertas(desde: Fecha = "", hasta: Fecha = "", nivel_minimo: Literal["informativo", "aviso", "alerta"] = "informativo") -> dict[str, Any]:
        return consultas.alertas(config, ahora(), desde, hasta, nivel_minimo)

    @herramienta("medidor_resumen", "Medidor de EBSA", LECTURA,
                 "Medidor instalado, lectura estimada ahora (última lectura física + lo que midió el SEC-C) y el periodo aún sin facturar.")
    def medidor_resumen() -> dict[str, Any]:
        return consultas.medidor_resumen(config, ahora())

    @herramienta("lecturas_medidor", "Lecturas del medidor", LECTURA,
                 "Lecturas físicas registradas del medidor (con su id), de la más reciente a la más antigua, y cuánto avanzó frente a lo medido por el SEC-C.")
    def lecturas_medidor(limite: Annotated[int, Field(ge=1, le=500)] = 50) -> dict[str, Any]:
        return consultas.lecturas_medidor(config, ahora(), limite)

    @herramienta("facturas_medidor", "Facturas en Medidor", LECTURA,
                 "Facturas resumidas registradas en Medidor (periodo, consumo, tarifa, cargos, total), con desglose y ahorro estimado por los paneles.")
    def facturas_medidor() -> dict[str, Any]:
        return consultas.facturas_medidor(config, ahora())

    @herramienta("estimar_factura", "Estimar la próxima factura", LECTURA,
                 "Estimación de UN-SUA de la próxima factura de EBSA: kWh proyectados, valor con la tarifa y cargos de la última factura, rango, "
                 "cargos no incluidos y supuestos. No es lo que cobrará EBSA. fecha_lectura opcional (AAAA-MM-DD).")
    def estimar_factura(fecha_lectura: str = "") -> dict[str, Any]:
        return consultas.estimar_factura(config, ahora(), fecha_lectura)

    @herramienta("facturas_ebsa", "Facturas EBSA", LECTURA,
                 "Lista de facturas de EBSA registradas (ficha completa copiada del papel): id, mes, periodo, consumo, total, archivos y versiones.")
    def facturas_ebsa() -> dict[str, Any]:
        return consultas.facturas_ebsa(config, ahora())

    @herramienta("factura_ebsa", "Factura EBSA", LECTURA,
                 "Ficha completa de una factura de EBSA por id: cliente, lecturas, liquidación, componentes del CU, calidad, detalle de cobros, histórico.")
    def factura_ebsa(id: Annotated[int, Field(ge=1)]) -> dict[str, Any]:
        return consultas.factura_ebsa(config, ahora(), id)

    @herramienta("historial_factura_ebsa", "Historial de una factura EBSA", LECTURA,
                 "Versiones anteriores de una factura de EBSA (cómo estaba antes de cada cambio).")
    def historial_factura_ebsa(id: Annotated[int, Field(ge=1)]) -> dict[str, Any]:
        return consultas.historial_factura_ebsa(config, ahora(), id)

    @herramienta("revisar_factura_ebsa", "Revisar una factura EBSA", LECTURA,
                 "Valida una ficha de factura de EBSA y busca si ya está registrada, SIN guardar. Úsala antes de registrar_factura_ebsa. "
                 "id: para revisar los cambios de una factura existente.")
    def revisar_factura_ebsa(datos: FacturaEBSA, id: Annotated[int, Field(ge=1)] | None = None) -> dict[str, Any]:
        return consultas.revisar_factura_ebsa(config, ahora(), datos.model_dump(exclude_none=True), id)

    @herramienta("registro_conector", "Registro del conector", LECTURA,
                 "Últimas acciones hechas desde Claude por el conector (quién, cuándo, qué y el valor anterior, para deshacer a mano).")
    def registro_conector(limite: Annotated[int, Field(ge=1, le=200)] = 20, herramienta: str = "") -> dict[str, Any]:
        return consultas.registro_conector(config, ahora(), limite, herramienta)

    # ── Escritura ──
    @herramienta("registrar_lectura_medidor", "Registrar lectura del medidor", REGISTRO,
                 "Guarda una lectura física del medidor de EBSA (lo que marca en pantalla). Muestra antes al usuario la fecha, hora y kWh.")
    def registrar_lectura_medidor(fecha_hora: Fecha, importacion_kwh: Annotated[float, Field(ge=0)],
                                  exportacion_kwh: Annotated[float, Field(ge=0)] | None = None, nota: str = "", ctx: Context = None) -> dict[str, Any]:
        return acciones.registrar_lectura(config, _correo(ctx, stdio), fecha_hora, importacion_kwh, exportacion_kwh, nota)

    @herramienta("corregir_lectura_medidor", "Corregir lectura del medidor", CAMBIO,
                 "Corrige una lectura registrada por id. Solo cambia los campos que se indiquen.")
    def corregir_lectura_medidor(id: Annotated[int, Field(ge=1)], fecha_hora: Fecha | None = None,
                                 importacion_kwh: Annotated[float, Field(ge=0)] | None = None,
                                 exportacion_kwh: Annotated[float, Field(ge=0)] | None = None, nota: str | None = None,
                                 ctx: Context = None) -> dict[str, Any]:
        return acciones.corregir_lectura(config, _correo(ctx, stdio), id, fecha_hora, importacion_kwh, exportacion_kwh, nota)

    @herramienta("borrar_lectura_medidor", "Borrar lectura del medidor", CAMBIO,
                 "Borra una lectura del medidor por id. Queda copia en registro_conector.")
    def borrar_lectura_medidor(id: Annotated[int, Field(ge=1)], ctx: Context = None) -> dict[str, Any]:
        return acciones.borrar_lectura(config, _correo(ctx, stdio), id)

    @herramienta("configurar_medidor", "Configurar el medidor", CAMBIO,
                 "Datos del medidor de EBSA. Con el mismo tipo corrige el medidor actual (lo no indicado se conserva); con otro tipo o nuevo=true "
                 "registra un medidor nuevo (sus lecturas no se mezclan con las del anterior). exportacion: cómo responde a la energía exportada.")
    def configurar_medidor(tipo: Literal["convencional", "bidireccional"],
                           exportacion: Literal["sin_confirmar", "retrocede", "se_detiene"] | None = None,
                           marca: str | None = None, modelo: str | None = None, serie: str | None = None, anio: int | None = None,
                           constante: float | None = None, notas: str | None = None, nuevo: bool = False, ctx: Context = None) -> dict[str, Any]:
        return acciones.configurar_medidor(config, _correo(ctx, stdio), tipo, exportacion, marca, modelo, serie, anio, constante, notas, nuevo)

    @herramienta("registrar_factura_medidor", "Registrar factura en Medidor", REGISTRO,
                 "Guarda una factura resumida en Medidor (la que usan la estimación y el ahorro). Rechaza un periodo repetido salvo permitir_duplicado.")
    def registrar_factura_medidor(factura: FacturaMedidor, permitir_duplicado: bool = False, ctx: Context = None) -> dict[str, Any]:
        return acciones.registrar_factura_medidor(config, _correo(ctx, stdio), factura.model_dump(), permitir_duplicado)

    @herramienta("editar_factura_medidor", "Editar factura de Medidor", CAMBIO,
                 "Cambia campos de una factura de Medidor por id; lo no indicado se conserva. «cargos» reemplaza la lista completa.")
    def editar_factura_medidor(id: Annotated[int, Field(ge=1)], cambios: CambiosFacturaMedidor, ctx: Context = None) -> dict[str, Any]:
        return acciones.editar_factura_medidor(config, _correo(ctx, stdio), id, cambios.model_dump(exclude_unset=True))

    @herramienta("borrar_factura_medidor", "Borrar factura de Medidor", CAMBIO,
                 "Borra una factura de Medidor por id. Queda copia en registro_conector.")
    def borrar_factura_medidor(id: Annotated[int, Field(ge=1)], ctx: Context = None) -> dict[str, Any]:
        return acciones.borrar_factura_medidor(config, _correo(ctx, stdio), id)

    @herramienta("registrar_factura_ebsa", "Registrar factura EBSA", REGISTRO,
                 "Guarda la ficha completa de una factura de EBSA. Obligatorios: mes, desde, hasta, activa.consumoMes o activa.totalConsumo y totalPagar. "
                 "Rechaza duplicados salvo permitir_duplicado. Devuelve sugerencia_medidor para registrar también la factura resumida.")
    def registrar_factura_ebsa(datos: FacturaEBSA, permitir_duplicado: bool = False, ctx: Context = None) -> dict[str, Any]:
        return acciones.registrar_factura_ebsa(config, _correo(ctx, stdio), datos.model_dump(exclude_none=True), permitir_duplicado)

    @herramienta("editar_factura_ebsa", "Editar factura EBSA", CAMBIO,
                 "Cambia campos de una factura de EBSA por id; lo no indicado se conserva (los grupos se mezclan campo a campo; las listas se reemplazan). "
                 "La versión anterior queda en el historial.")
    def editar_factura_ebsa(id: Annotated[int, Field(ge=1)], cambios: FacturaEBSA, permitir_duplicado: bool = False,
                            ctx: Context = None) -> dict[str, Any]:
        return acciones.editar_factura_ebsa(config, _correo(ctx, stdio), id, cambios.model_dump(exclude_unset=True), permitir_duplicado)

    @herramienta("borrar_factura_ebsa", "Borrar factura EBSA", CAMBIO,
                 "Borra una factura de EBSA por id, con su historial. Si tiene archivos adjuntos se niega: eso se hace en el panel.")
    def borrar_factura_ebsa(id: Annotated[int, Field(ge=1)], ctx: Context = None) -> dict[str, Any]:
        return acciones.borrar_factura_ebsa(config, _correo(ctx, stdio), id)

    # ── Indicaciones ──
    @servidor.prompt(name="registrar_factura", title="Registrar una factura desde una foto o PDF")
    def registrar_factura() -> str:
        return ("Voy a adjuntar una factura de EBSA. 1) Lee todos los campos tal como aparecen, sin inventar ni completar. "
                "2) Llama a revisar_factura_ebsa y muéstrame los datos y si parece repetida. 3) Cuando confirme, registrar_factura_ebsa. "
                "4) Muéstrame sugerencia_medidor y, si la confirmo, registrar_factura_medidor.")

    @servidor.prompt(name="revision_semanal", title="Revisión semanal de la planta")
    def revision_semanal() -> str:
        return ("Haz una revisión de la última semana de UN-SUA: estado_captura, alertas (resume por nivel y lo más importante), "
                "energia_generada por día, balance_energia, y estimar_factura. Cita cifras tal cual, con su cobertura.")

    return servidor


def app_http(config, claves=None):
    """App ASGI: Acceso (Host, JWT y correo) delante del transporte Streamable HTTP sin estado."""
    from mcp.server.transport_security import TransportSecuritySettings
    from .acceso import Acceso
    servidor = crear(config)
    # En modo remoto el Host y la sesión los comprueba Acceso; la protección de la librería
    # solo admite localhost y rechazaría la dirección pública.
    seguridad = None if config.modo == "local" else TransportSecuritySettings(enable_dns_rebinding_protection=False)
    app = servidor.streamable_http_app(stateless_http=True, json_response=True, transport_security=seguridad)
    return Acceso(app, config, claves)
