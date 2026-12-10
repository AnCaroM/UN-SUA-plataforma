# Conector MCP

El conector deja consultar y registrar datos de UN-SUA desde Claude: claude.ai (web y celular), Claude Desktop y Claude Code. Usa la misma información que el panel: inversor, vatímetro, generación, alertas, medidor, lecturas, facturas, estimación de la próxima factura y datos de referencia.

El código está en `unsua/conector/` y corre en la Raspberry como el servicio `unsua-mcp` en `127.0.0.1:3200`. Hacia afuera se publica como `https://mcp.un-sua.online/mcp`, detrás de Cloudflare Access.

```
Claude ── HTTPS + inicio de sesión de Cloudflare Access ──▶ mcp.un-sua.online ──túnel──▶ 127.0.0.1:3200 (unsua-mcp)
                                                                                         │ en proceso
                                                                                         ▼
                                                     unsua/{saj,anomalias,medidor,facturas,estimacion}.py
```

## Herramientas

Las fechas se dan en hora de Bogotá (`2026-12-09` o `2026-12-09T14:30`). Cada resultado tiene un tope de 100.000 caracteres; si un rango no cabe, se pide uno más corto.

### Consulta

Claude las usa sin pedir confirmación.

| Herramienta | Qué entrega |
|---|---|
| `info_sistema` | Módulos, variables con unidades, límites y desde cuándo hay datos de cada fuente |
| `estado_actual` | Última lectura del inversor y del vatímetro, energía de hoy y antigüedad |
| `estado_captura` | Último intento y último éxito de cada equipo, éxito en 24 h y 7 días |
| `historico` | Serie y resumen de una variable del inversor o del vatímetro (30 días como máximo) |
| `energia_generada` | kWh generados por día, semana o mes |
| `comparar_periodos` | Una variable en dos periodos y la diferencia |
| `balance_energia` | kWh importados, exportados, generados, autoconsumidos y demandados, con cobertura; también por día |
| `alertas` | Hallazgos del detector (hasta 100) y el estado de cada regla |
| `medidor_resumen` | Medidor instalado, lectura estimada y periodo sin facturar |
| `lecturas_medidor` | Lecturas físicas, comparadas con lo que midió el SEC-C |
| `facturas_medidor` | Facturas resumidas de Medidor con desglose y ahorro estimado |
| `estimar_factura` | Próxima factura estimada, rango y supuestos |
| `facturas_ebsa` | Lista de facturas EBSA |
| `factura_ebsa` | Ficha completa de una factura EBSA, con los datos de sus archivos (no los archivos) |
| `historial_factura_ebsa` | Versiones anteriores de una factura EBSA |
| `revisar_factura_ebsa` | Valida una ficha y busca duplicados, sin guardar |
| `registro_conector` | Últimas acciones hechas por el conector, con el valor anterior |

### Escritura

Solo para los correos de `UNSUA_MCP_ESCRITURA`. Claude pide confirmación antes de las que cambian o borran algo (`destructiveHint`).

| Herramienta | Qué hace |
|---|---|
| `registrar_lectura_medidor` | Nueva lectura física: fecha y hora, kWh y nota |
| `corregir_lectura_medidor` | Cambia una lectura por `id`; lo que no se indica se conserva |
| `borrar_lectura_medidor` | Borra una lectura por `id` |
| `configurar_medidor` | Tipo, exportación, marca, modelo, serie, año, constante y notas; lo no indicado se conserva. Con `nuevo` registra un medidor distinto |
| `registrar_factura_medidor` | Factura resumida: periodo, lecturas, consumo, tarifa, cargos y total |
| `editar_factura_medidor` | Cambios parciales por `id` |
| `borrar_factura_medidor` | Borra por `id` |
| `registrar_factura_ebsa` | Ficha completa. Rechaza duplicados salvo `permitir_duplicado`. Devuelve `sugerencia_medidor`, la factura resumida que se puede registrar en Medidor |
| `editar_factura_ebsa` | Cambios parciales por `id`; la versión anterior queda en el historial |
| `borrar_factura_ebsa` | Borra por `id`. Se niega si la factura tiene archivos: esa se borra en el panel |

Las validaciones son las mismas del panel y su mensaje llega tal cual a Claude. Los PDF y fotos se siguen subiendo en el panel.

### Indicaciones

- **Registrar factura**: leer la foto o el PDF, revisar la ficha, mostrarla, registrarla y proponer la resumida para Medidor.
- **Revisión semanal**: captura, alertas, energía generada por día, balance y factura estimada.

## Protecciones

- **Quién entra**: Cloudflare Access pide iniciar sesión. El servicio vuelve a comprobar el JWT de Access (`Cf-Access-Jwt-Assertion`: firma, `iss`, `aud`, vencimiento) y que el correo esté en `UNSUA_MCP_EMAILS`. Sin configuración completa responde 503.
- **Quién escribe**: solo `UNSUA_MCP_ESCRITURA`. Los demás consultan.
- **Registro**: cada escritura, aunque falle, queda en `data/conector.sqlite3` con correo, hora, argumentos, resultado y el valor de antes y de después. Con eso se puede deshacer una corrección o un borrado.
- **Límite**: 30 escrituras por hora por persona. Las escrituras van una a la vez.
- **Fuera de alcance**: el conector no toca equipos, el recolector, la red, el SEC-C ni el asistente de OpenAI.
- **Datos personales**: las facturas se entregan completas (nombre, dirección, cuenta). Con `UNSUA_MCP_DATOS_PERSONALES=0` se ocultan.

## Configuración en la Raspberry

`data/conector.env` (modo 600; lo lee systemd):

```
UNSUA_MCP_AUTH=cloudflare
UNSUA_MCP_HOST=mcp.un-sua.online
UNSUA_MCP_ISSUER=https://<equipo>.cloudflareaccess.com
UNSUA_MCP_AUD=<AUD de la aplicación de Access del conector>
UNSUA_MCP_EMAILS=persona1@correo,persona2@correo
UNSUA_MCP_ESCRITURA=persona1@correo
```

Instalación, una vez:

```bash
cd ~/UN-SUA
scripts/install-mcp-service.sh
```

Actualizaciones: `git merge --ff-only origin/main` y reiniciar con `sudo systemctl restart unsua-mcp` (o `kill -KILL` del proceso; systemd lo levanta).

### Cloudflare

1. **Access**: aplicación self-hosted para `mcp.un-sua.online` con la misma política de correos del panel. En *Advanced settings* se activa **Managed OAuth** con las devoluciones `https://claude.ai/api/mcp/auth_callback` y `https://claude.com/api/mcp/auth_callback`, y clientes en `localhost` y `127.0.0.1` (Claude Code). Token de acceso de 15 minutos y sesión de 7 días; Access revisa la política en cada renovación. El AUD de esta aplicación va en `UNSUA_MCP_AUD`.
2. **Túnel** `unsua-rpi`: dirección pública `mcp.un-sua.online` → `http://localhost:3200`, sin tocar las del panel y SSH.

## Añadirlo en Claude

- **claude.ai** (también queda en el celular y en Claude Desktop): *Configuración › Conectores › Añadir conector personalizado*, con la URL `https://mcp.un-sua.online/mcp`. Al conectar se abre el inicio de sesión de Cloudflare Access. En planes Team o Enterprise solo un Owner puede añadir conectores personalizados.
- **Claude Code**:

  ```bash
  claude mcp add --transport http unsua https://mcp.un-sua.online/mcp
  ```

  Luego `/mcp` para iniciar sesión.
- **Claude Code en la misma Raspberry**, sin red: `claude mcp add unsua -- bash -c 'cd ~/UN-SUA && exec .venv/bin/python -m unsua.conector --stdio'`. Solo consulta; con `--escritura` también registra.

## Revocar

- Quitar a alguien: sacar su correo de `UNSUA_MCP_EMAILS` (y de la política de Access) y reiniciar `unsua-mcp`.
- Cortar todo: `sudo systemctl stop unsua-mcp`, o quitar la dirección `mcp.un-sua.online` del túnel.
- Las sesiones de Access se revocan en Cloudflare Zero Trust › *Users*.

## Pruebas

```bash
UNSUA_SAJ_CONFIG=/nonexistent .venv/bin/python -m pytest -q tests/test_conector.py tests/test_conector_acceso.py
```

Sin red: cliente MCP en memoria contra bases temporales, y JWT firmados con claves efímeras.
