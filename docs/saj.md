# Captura real SAJ R6

Equipo validado: R6-10K-T2-32-LV, serie R6G2103J2616E07595, tipo 45, producto 1020229700EN022153. Conexión original: puerto dedicado RS485, unidad 1, 9600 8N1. El recolector utiliza únicamente FC03. No añadir otro maestro (por ejemplo SEC-C) al mismo bus. Desde el 23/11/2026 se validó también la lectura del mismo R6 mediante Modbus TCP a través del eSolar SEC-C (hardware V4.2, firmware V1.056), sin conectar la Raspberry al RS485 del control de exportación.

Mapa SAJ 0x6000 contrastado con lecturas reales del 22/11/2026. Bloques consultados: identidad 0x8F00/29 registros y mediciones 0x6000/75 registros. Firmware de pantalla 6.210 y control 2.588. El adaptador comprueba serie, tipo y potencia nominal antes de leer telemetría; no selecciona mapas por ensayo automático. Si otro firmware no admite el bloque completo, el intento falla y debe diagnosticarse: no se cambia silenciosamente de mapa.

Referencia primaria: documento SAJ Modbus Communication Protocol A7.2, copia en https://github.com/wimb0/saj-modbus/blob/main/map-modbus-communication-protocol-saj-r5-r6-c6.pdf. La correspondencia de la variante concreta se contrastó con respuestas físicas; los nombres de familias del documento no bastan para elegir un mapa.

## Datos y calidad

- Una muestra cada 60 s, con hora UTC de la Raspberry (sincronizar su reloj). El reloj del inversor se conserva por separado, sin asumir su zona horaria.
- Potencia, tensión y corriente de PV1/PV2; potencia activa/reactiva y factor de potencia total; tensión fase–neutro, corriente, frecuencia, potencia, factor de potencia y componente DC de cada fase; temperatura del disipador e interior; bus DC, tensión neutro–tierra y corriente residual reportada. Ver FIELDS en unsua/saj.py para unidades y escalas.
- SQLite independiente en data/saj.sqlite3, con intentos correctos/fallidos y registros originales para reinterpretación posterior. 0xFFFF (o 0xFFFFFFFF) no disponible se guarda como null. Ceros se conservan como valores; una lectura fallida no genera muestra.
- No se interpretan como disponibles los sensores de temperatura por fase que devolvieron cero. Sus registros originales sí se conservan. Los contadores de energía se decodifican según la sección Energía de hoy. No se calcula consumo doméstico, exportación ni eficiencia con muestras tomadas en momentos distintos.
- Captura exclusiva por proceso y acceso exclusivo al puerto serie. Base en modo WAL. No rellena cortes ni sustituye datos anteriores. La web solo consulta SQLite y nunca abre el puerto.
- Sin borrado automático de históricos: vigilar espacio en disco y hacer copias con la API backup de SQLite, no copiando solo el archivo principal mientras hay escrituras.
- Variables UNSUA_SAJ_DB (archivo), UNSUA_SAJ_PORT (ruta estable) y UNSUA_SAJ_SERIAL (serie esperada). La web y el servicio deben compartir UNSUA_SAJ_DB si se cambia. El servicio entregado usa las rutas por defecto.

## Instalación en la Raspberry

Con el código actualizado, dependencias y web construida:

```bash
cd ~/UN-SUA
.venv/bin/python -m pip install --only-binary=:all: -r requirements-rpi.txt
.venv/bin/python -m pytest -q
# Si ya existe el servicio, detenerlo antes de una consulta manual:
sudo systemctl stop unsua-saj.service 2>/dev/null || true
.venv/bin/python -m unsua.saj collect --once
bash scripts/install-saj-service.sh
cd web
UNSUA_LOW_MEMORY=1 NODE_OPTIONS=--max-old-space-size=1024 npm run build
sudo systemctl restart unsua-web
```

El servicio arranca automáticamente tras reiniciar y continúa con SSH cerrado. Fallos de comunicación se registran y vuelve a intentar; de noche el inversor puede dejar de responder. No se requieren internet, el PC ni el navegador para capturar. Cloudflare sí requiere internet para el acceso remoto.

Estado y diagnóstico:

```bash
systemctl status unsua-saj --no-pager
journalctl -u unsua-saj -n 30 --no-pager
.venv/bin/python -m unsua.saj read --hours 1
```

El panel abre /inversor como inicio. La vista permite elegir una variable y 1 h/24 h/7 días, se actualiza cada 30 s, identifica datos obsoletos y exporta CSV de todas las variables. El CSV conserva muestras individuales; la gráfica usa medias por intervalo (último valor para estados) y deja vacío cualquier intervalo con muestras faltantes. Autenticación Cloudflare y lista de correos existentes protegen página, API y descarga.

Para detener exclusivamente esta captura: sudo systemctl disable --now unsua-saj. Los datos guardados permanecen disponibles.

## Energía de hoy

Contador diario 0x600A/0x600B, uint32 con palabra alta primero, escala 0,01 kWh. Contador acumulado 0x6004/0x6005, misma escala. Se conservan ambos en cada nueva muestra. Los históricos anteriores ya contienen esos registros originales: se decodifican al leerlos, sin modificar sus filas. La tarjeta de hoy usa la última muestra global, independientemente del periodo de gráfica. Exige que el día de recepción en Bogotá y la fecha del inversor sean hoy; si no coinciden, muestra Sin dato. Un cero reportado es válido; un contador no disponible no se sustituye por cero. No extrapola al resto del día ni estima energía para cortes.

## Vista por horas y captura por minuto

La captura nueva usa intervalos de 60 segundos. La migración añade interval_seconds a saj_attempts con 10 como valor histórico; no elimina lecturas previas. Cada nuevo intento declara su cadencia de 60 segundos. El panel y CSV aceptan 1, 3, 6, 12, 24 y 168 horas, o un rango UTC explícito de hasta siete días. La selección de horas del navegador se interpreta en Bogotá (UTC−05:00). El zoom de la gráfica usa un selector inferior. Los fallos explícitos y los saltos sin lectura se conservan como huecos al resumir ambas cadencias. El estado Apagado o sin respuesta indica ausencia de respuesta Modbus: no confirma un apagado eléctrico. Si faltan intentos recientes, el estado es Captura detenida, no inversor apagado.


## Lectura por red local mediante SEC-C

El SEC-C mantiene sus enlaces RS485 con el inversor y el vatímetro y el control de exportación. La Raspberry consulta por TCP el SEC-C de la misma red local. Se verificaron en el equipo real la identidad exacta y los mismos bloques 0x8F00/29 y 0x6000/75, unidad 1 y puerto 502. Tener el puerto abierto, por sí solo, no prueba compatibilidad: se validan serie, tipo y potencia antes de aceptar muestras.

La configuración persistente del recolector está en `data/saj-connection.json`, fuera de Git, con permisos 600:

```json
{"transport":"tcp","host":"192.0.2.20","tcp_port":502}
```

Sustituir la IP de documentación por la IP local comprobada del SEC-C. Reservarla en el DHCP del router evita que cambie. Si no se puede reservar y el router le da otra IP (por ejemplo tras un corte de luz), el recolector la busca solo (`unsua/sec_c.py`): tras 3 minutos seguidos sin conexión con el SEC-C, prueba el puerto 502 en la misma red /24 y acepta el primer equipo cuyo vatímetro responda con tensión y frecuencia válidas y cuyo inversor, si contesta, tenga la serie validada. Guarda la IP nueva en este archivo y lo deja en el registro (`sec_c_search`). Repite la búsqueda como mucho cada 15 minutos. No busca si la IP viene de `UNSUA_SAJ_HOST`. No publicar el puerto 502 en Internet ni modificar el límite de exportación para obtener datos.

Las variables `UNSUA_SAJ_TRANSPORT`, `UNSUA_SAJ_HOST` y `UNSUA_SAJ_TCP_PORT` permiten sobrescribir esos valores. `UNSUA_SAJ_CONFIG` cambia la ubicación del archivo. Sin archivo ni selección explícita se conserva el transporte serie original. Una configuración inválida o un fallo TCP nunca activan el USB como alternativa.

Se conserva la misma base SQLite, el mapa validado y la captura cada 60 segundos. Las muestras nuevas identifican su origen como `saj_modbus_tcp` y transporte `tcp`; las antiguas conservan `saj_rs485`. La web, CSV y consultas del asistente admiten ambos históricos. El servicio se recupera de fallos de red en intentos posteriores.

### Wi-Fi de la Raspberry

Con el ahorro de energía activo, el Wi-Fi de la Raspberry puede quedar asociado pero sin pasar tráfico durante horas (26 de noviembre y 2 de diciembre de 2026: sin panel remoto ni lecturas). `deploy/red/` lo desactiva (`wifi-sin-ahorro.conf` en NetworkManager) y agrega un vigía (`unsua-wifi-vigia.timer`): cada minuto prueba el router; tras 3 minutos sin respuesta apaga y enciende el Wi-Fi, y si 3 intentos no bastan reinicia la Raspberry, como mucho una vez cada 6 horas. Una caída de internet no lo activa. Instalar desde `~/UN-SUA` con `sudo bash deploy/red/instalar.sh` (no corta la red); quitar con `--quitar`. Registro: `journalctl -u unsua-wifi-vigia`.

## Vatímetro y demanda del hogar

Perfil explícito `sec-c-v1`, validado el 23/11/2026 en el SEC-C V4.2 / V1.056 de esta instalación y CHINT DTSU666 100 A/40 mA. Añadir `"meter":"sec-c-v1"` al archivo anterior para habilitarlo. Sin ese perfil no se consulta el vatímetro. No conectar el USB como segundo maestro ni modificar el límite de exportación, que sigue perteneciendo al SEC-C.

Lectura única FC03 / unidad TCP 1 / bloque `0x848A`, 44 palabras. Se utiliza la caché de potencia del SEC-C, no una consulta directa al bus del CHINT. Palabras altas primero:

| Magnitud | Dirección | Tipo / escala |
|---|---|---|
| Potencia nominal disponible | 0x848B | u32 W |
| Generación AC agregada | 0x848D | i32 W |
| Consumo comunicado por SEC-C | 0x8493 | i32 W |
| Intercambio neto con la red | 0x8496 | i32 W; positivo = importación |
| Potencias activas de fases | 0x84A1 / 0x84A9 / 0x84B1 | i32 W |
| Tensiones de fases | 0x849E / 0x84A6 / 0x84AE | u16 × 0,1 V |
| Frecuencias de fases | 0x84A0 / 0x84A8 / 0x84B0 | u16 × 0,01 Hz |

Referencia documental: hoja *Real-time Data Table* del [mapa eManager / SEC-C compartido en la discusión técnica](https://github.com/stanus74/home-assistant-saj-h2-modbus/discussions/182). La implementación se limita a direcciones contrastadas con respuestas del equipo real. No se aplican a ciegas las escalas de corrientes ni los contadores de energía del mapa general: algunos registros no están soportados en este firmware.

Se contrastaron las potencias totales con la suma de fases y el balance con el consumo comunicado. El signo positivo de importación se corroboró sin generación y con el contador de importación creciente. La rama negativa de exportación se prueba con tramas de ensayo; no se fuerza exportación para probarla. No se certifica el control de inyección cero ni la ubicación/sentido de los TC con estas comprobaciones.

Para cada muestra se calcula `importación = max(red,0)`, `exportación = max(-red,0)` y `demanda = generación + red`. Son intercambios **netos entre las tres fases**, no la suma de importaciones y exportaciones simultáneas por fase. Se asume un único punto de intercambio que abarca todas las cargas y esta generación, sin otra fuente ni batería. Un balance negativo/incoherente, fases inválidas, bloque incompleto o potencia nominal desconocida rechaza la muestra. Las tolerancias de coherencia son 10 W o 2 %, el mayor.

De noche se observó que el SEC-C continúa comunicando las fases del vatímetro y pone modo, potencia nominal y generación en cero cuando el R6 deja de responder. Ese cero proviene de la lectura del controlador; no se sustituye con cero una consulta fallida. La captura del vatímetro es independiente del resultado de la consulta directa al inversor. Una respuesta TCP solo confirma que respondió el SEC-C; el protocolo no aporta una marca temporal de actualización del vatímetro dentro de su caché.

Persistencia independiente en `saj_meter_samples` y `saj_meter_attempts`, dentro de la misma base SQLite. Se guardan el bloque original, la hora de recepción, las potencias y la procedencia `saj_sec_c_meter_tcp`. Los intentos y las muestras anteriores del R6 no se reescriben. No se rellenan curvas anteriores al inicio de esta captura.

El panel muestra las cuatro curvas en kW: importación roja, generación amarilla, exportación verde y demanda morada, con trazos distintos para las curvas coincidentes. Los filtros por horas y rango se aplican a ambas gráficas y cada una tiene su zoom independiente. Las direcciones se separan **antes** del promedio; un fallo o minuto perdido mantiene un hueco en el agregado. El CSV de demanda conserva cada muestra en W, sin promedios, mediante `/api/saj?format=csv&dataset=flows` o `.venv/bin/python -m unsua.saj export --flows --hours 24`. Se mantiene la misma autenticación de históricos y descargas.


## Catálogo ampliado y originales

El catálogo contiene 51 variables del inversor y 24 del vatímetro y balance. El intervalo de captura continúa en 60 s y se mantienen los dos bloques de lectura existentes: no se consulta el RS485 del control ni se escriben ajustes.

Inversor: se añaden energía del mes/año, horas totales/diarias, contador y secuencia de errores, secuencia de parámetros, seis palabras de fallas y cuenta regresiva. También se conserva como tal el contador energético de 0x601B: su periodo no está confirmado y no se usa como energía diaria ni acumulada del proyecto. Todas estas palabras ya forman parte del bloque original 0x6000/75; la interpretación de históricos se realiza al leer, sin reescribir las filas. Los contadores y códigos se agregan por último valor, nunca promediando bitmaps. El código de fallas original no equivale a un diagnóstico ni certifica ausencia de fallos.

Vatímetro: cada fase expone V, A, Hz, W, VA y factor de potencia. En esta variante se comprobó la corriente con escala **0,01 A**, en contraste con el mapa genérico eManager que indica 0,1 A. Se contrastó con `S ≈ V·|I|` y `|P| ≈ S·|PF|` sobre las tramas reales del 23/11/2026. Se aceptan diferencias de 10 VA/W o 5 % para estas verificaciones; PF debe estar entre −1 y 1 y |I| ≤ 100 A. Una magnitud adicional incoherente queda en null sin perder el balance de potencia validado. Los históricos de corriente/VA/PF se recuperan de las tramas originales ya almacenadas. Las lecturas de los cuatro flujos siguen siendo netas entre fases.

Los bloques genéricos 0x8500/0x852E/0x8536/0x853E no entregaron contadores compatibles de forma consistente en este firmware. El registro genérico de potencia reactiva 0x84E8 respondió ceros sin corroboración. No se publican esos ceros como contadores o potencia reactiva medida. Tampoco se presentan como temperaturas los registros reservados o incompatibles ni como resistencia los códigos de aislamiento cuya interpretación no se ha confirmado. Se conservan sus palabras originales en el bloque recibido.

La interfaz incorpora búsqueda en ambos catálogos, histórico/comparación del vatímetro y CSV completos por origen. El asistente puede consultar el histórico de todas las variables de ambos catálogos con procedencia y unidades; las energías kWh siguen basándose exclusivamente en el contador diario validado del inversor.

`/api/saj?format=ndjson&dataset=all&hours=24` descarga los originales de ambos equipos, ordenados por tiempo, sin rellenar muestras ausentes ni forzar coincidencia entre orígenes. Alternativas: dataset=inverter o meter. Cada línea es el payload original con timestamp UTC, procedencia, valores guardados y palabras recibidas. Los campos interpretados de un payload antiguo pueden ser menos que los del catálogo actual: el bloque original permanece intacto. La descarga se transmite por partes para evitar cargar toda la semana en memoria y se cancela al desconectar el cliente. La autenticación es la misma que para los históricos. Por CLI: `.venv/bin/python -m unsua.saj raw --dataset all --hours 24`.
