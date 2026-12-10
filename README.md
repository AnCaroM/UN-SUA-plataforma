# UN-SUA

Plataforma IoT en el borde para monitorizar una instalación fotovoltaica residencial conectada a red. Una Raspberry Pi 5 lee cada minuto el inversor SAJ R6-10K-T2-32-LV y el medidor de exportación DTSU666, guarda las lecturas en SQLite y las muestra en un panel web. Encima de esos datos hay un detector de anomalías, un asistente conversacional, avisos por WhatsApp o correo y un conector MCP para Claude.

Es el prototipo del trabajo de grado *Análisis, diseño e implementación de un prototipo sistema IoT basado en Raspberry Pi para la gestión, monitorización y análisis de rendimiento de paneles solares fotovoltaicos* (Ingeniería de Sistemas y Computación, Universidad Nacional de Colombia, 2026), de Andrés David Caro Mora y Daniel Alejandro Ochoa Ruiz, dirigido por Jorge Eduardo Ortiz Triviño. Este repositorio es la copia pública del código, sin el historial de desarrollo. Los resultados de la tesis se obtuvieron con la versión del 10 de diciembre de 2026; esta copia solo cambia los componentes de la interfaz, que ahora son propios.

## Cómo funciona

- **Solo lectura.** La Pi consulta al controlador de exportación SEC-C por Modbus TCP (puerto 502, unidad 1) y usa únicamente la función 0x03. Nunca escribe en el inversor ni en el SEC-C. El puerto RS485 dedicado del inversor quedó validado como vía alternativa.
- **La captura no depende de nada más.** El colector es un servicio de systemd independiente del navegador, de SSH y del asistente. Un fallo de lectura queda registrado como un intento fallido, nunca como un cero ni como una copia del valor anterior.
- **Cinco servicios en la Pi:** `unsua-saj` (colector), `unsua-web` (panel Next.js), `unsua-mcp` (conector MCP), `unsua-avisos` (avisos) y `cloudflared` (túnel de acceso remoto). Solo el colector escribe muestras; los demás las leen en modo solo lectura.
- **Las cifras salen de funciones deterministas.** El panel, el asistente y el conector usan la misma capa de consultas, así que muestran los mismos valores. El modelo de lenguaje solo elige herramientas y redacta.

## Funciones

- **Inversor SAJ** (`/inversor`): potencia, entradas PV1 y PV2, las tres fases AC, temperaturas, estado de la captura, históricos y descargas en CSV y NDJSON. Incluye la demanda de la vivienda medida por el vatímetro del SEC-C, que sigue leyendo con el inversor dormido. Ver [docs/saj.md](docs/saj.md).
- **Alertas**: once reglas explicables en tres capas (calidad de datos, equipo y red, historia propia), con umbrales tomados de la regulación colombiana, de los códigos del fabricante y del historial de la instalación. No necesita sensores de irradiancia. Ver [docs/anomalias.md](docs/anomalias.md).
- **Medidor** (`/medidor`): el medidor de EBSA con la última muestra del vatímetro, las lecturas físicas y el ahorro estimado por autoconsumo. Cada cifra dice de dónde viene. Ver [docs/medidor.md](docs/medidor.md).
- **Facturas EBSA** (`/facturas`): registro manual de cada factura en un formulario con la forma de la impresa, con comprobaciones de coherencia y el original opcional. Ver [docs/facturas.md](docs/facturas.md).
- **Asistente** (`/asistente`): responde en español con once herramientas de solo lectura y dibuja gráficas con los datos consultados. Usa la API de OpenAI si hay una clave, o un modelo local con Ollama (`models/Modelfile`). No controla equipos ni diagnostica fallas.
- **Avisos**: el servicio `unsua-avisos` revisa cada minuto las últimas seis horas y avisa por WhatsApp, o por correo si ese envío falla, cuando empieza y cuando termina una desconexión, una falla del inversor, una tensión en nivel de desconexión o una corriente residual de 30 mA o más. Ver [docs/avisos.md](docs/avisos.md).
- **Conector MCP**: deja consultar y registrar lecturas y facturas desde Claude (web, escritorio y Claude Code), detrás de Cloudflare Access. No llega al inversor, al SEC-C ni al colector. Ver [docs/mcp.md](docs/mcp.md).

## Estructura

| Carpeta | Contenido |
| --- | --- |
| `unsua/` | Colector SAJ y SEC-C, almacenamiento, detector, medidor, facturas, asistente, avisos y conector MCP (Python). |
| `web/` | Panel Next.js. Los componentes de interfaz están en `web/ui/` y el sistema de diseño en `web/design-system/`. |
| `evaluacion/` | Pruebas de la evaluación de la tesis: rendimiento de la Pi, detección de fallas inyectadas y banco de preguntas del asistente. |
| `tests/` | Pruebas automáticas, con respuestas capturadas del inversor y dobles de prueba. |
| `deploy/` | Servicios de systemd, página de acceso de Cloudflare y ajustes de red de la Pi. |
| `scripts/` | Instaladores de la Pi y de cada servicio. |
| `docs/` | Documentación de cada módulo, de la instalación y del acceso remoto. |
| `models/` | `Modelfile` del modelo local para Ollama. |
| `Logo/` | Kit de marca de UN-SUA. |

## Instalación y operación

En la Raspberry Pi (Linux ARM64), con Python 3.11 o posterior y Node 20.9 o posterior:

```bash
bash scripts/install-rpi.sh
bash scripts/install-saj-service.sh
bash scripts/install-avisos-service.sh   # opcional
bash scripts/install-mcp-service.sh      # opcional
```

El instalador no crea datos artificiales. La guía completa está en [docs/instalacion-unsua-raspberry.md](docs/instalacion-unsua-raspberry.md); la preparación de la Pi con disco NVMe, en [docs/raspberry-pi-nvme.md](docs/raspberry-pi-nvme.md); y el acceso remoto, en [docs/acceso-remoto-cloudflare.md](docs/acceso-remoto-cloudflare.md).

```bash
systemctl status unsua-saj unsua-web unsua-mcp unsua-avisos --no-pager
journalctl -u unsua-saj -n 30 --no-pager
.venv/bin/python -m unsua.saj read --hours 1
```

**Asistente.** Con la variable `OPENAI_API_KEY` (o su archivo de clave) usa la API de OpenAI; sin ella, el modelo local: `ollama create unsua-qwen3:4b -f models/Modelfile` y `ollama serve`. `UNSUA_AI_PROVIDER` y `UNSUA_AI_MODEL`, o `data/agente.json`, fijan el proveedor y el modelo. Con la API, la pregunta y los resultados de las herramientas consultadas salen hacia el proveedor; el histórico no.

**Datos.** Las lecturas se guardan en `data/saj.sqlite3`; el medidor, en `data/medidor.sqlite3`; las facturas y sus originales, en `data/facturas.sqlite3` y `data/facturas-archivos/`. No se distribuyen con el repositorio. Al actualizar hay que conservar los datos, las credenciales y las copias de seguridad.

## Verificación

```bash
.venv/bin/python -m pytest -q
cd web
npm run test:auth
npm run build
```

Las pruebas usan respuestas capturadas del inversor y dobles de prueba; no se conectan a ningún equipo. La aplicación no tiene un modo que genere datos.

## Evaluación

Las pruebas de la tesis se repiten con los módulos de `evaluacion/`, sobre una copia congelada de los datos en `data/eval`:

```bash
.venv/bin/python -m evaluacion.pi --salida evaluacion_pi.json
.venv/bin/python -m evaluacion.deteccion --n 30 --semilla 2026
.venv/bin/python -m evaluacion.asistente --proveedor ollama --modelo unsua-qwen3:4b
```

`evaluacion.pi` mide latencias, retardo del panel, memoria y CPU, y arma una base de un año en `~/unsua-eval-anio` que borra al terminar.

## Diseño

La interfaz sigue el sistema de diseño de [web/design-system/README.md](web/design-system/README.md). Los colores, el logotipo y los iconos salen del kit de marca de [Logo/](Logo/LEEME.md). Los componentes (`Button`, `Badge`, `Alert`, `Input`, `Table`, el menú lateral y las gráficas) son propios y están en `web/ui/`; los iconos son de [Remix Icon](https://remixicon.com) (Apache 2.0) y las gráficas usan Recharts.
