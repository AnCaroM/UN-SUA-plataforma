# Detector de anomalías

`unsua/anomalias.py` revisa las lecturas que ya se guardan (inversor, vatímetro e intentos de captura) con reglas explicables. Cada hallazgo dice en qué se basa: una norma, un código del equipo, el historial propio o el satélite. No son diagnósticos ni instrucciones eléctricas, y nada habla con los equipos: abre la base en solo lectura.

Se ve en **Inversor › Alertas**, en la tarjeta «Alertas · últimos 7 días» del Resumen y en el asistente (`get_anomalies`). También por línea de comandos:

```
.venv/bin/python -m unsua.anomalias read --start <epoch> --end <epoch> [--min-severity info|warning|alert]
```

## Cómo se arma un hallazgo

- Los minutos que cumplen una regla se agrupan en **episodios**: se unen si los separan 5 minutos o menos. Cada regla exige una duración mínima, y las de tensión y frecuencia usan histéresis (1 V o 0,02 Hz) para no abrir y cerrar episodios con el ruido.
- La tensión de la red se resume en **un hallazgo por día** con todos sus momentos, para no llenar la lista.
- Severidades: `alert` (revisar pronto), `warning` (aviso) e `info` (para tener en cuenta). Siempre se muestran con icono y texto.
- Si a una regla le faltan datos o historial, queda **sin evaluar** con el motivo. Nunca se informa «sin alertas» de algo que no se evaluó.
- El periodo máximo es de 30 días. Las reglas que comparan con lo propio usan además los 14 días anteriores.

## Reglas

| Regla | Qué mira | Umbral | Base |
|---|---|---|---|
| Lecturas sin guardar | Minutos sin muestra del inversor ni del vatímetro; o solo del inversor entre las 7:00 y las 17:00, aunque el vatímetro responda (el detalle dice si el vatímetro leyó en ese tramo) | 10 min o más; alerta desde 2 h. Dice si fue falta de conexión con el SEC-C o si el recolector no intentó leer | Captura / inversor |
| Falla del inversor | Estado 3 o palabras de falla 0x6014–0x6019 | Código traducido con la tabla oficial; alerta si el día suma 30 min o más. Estado 3 breve y sin código (típico al arrancar) queda como informativo | Código del equipo |
| Errores nuevos | Sube el contador 0x600F sin falla visible | Cualquier subida; si coincide con una falla, se suma a ella | Código del equipo |
| Tensión de la red | Tensión por fase del vatímetro | Fuera de 108–132 V más de 1 minuto; alerta por debajo de 102 V o por encima de 138 V | Norma |
| Frecuencia de la red | Frecuencia del vatímetro | Fuera de 59,8–60,2 Hz | Norma |
| Strings PV1/PV2 | Razón de corrientes PV2/PV1 por hora del día | Puntaje robusto \|M\| > 3,5 frente a los 14 días anteriores durante 30 min o más, con ambas corrientes ≥ 0,5 A | Historial propio |
| Producción del día | kWh del día ÷ radiación satelital del día | Menos del 70 % de la mediana de los 14 días anteriores, en días con 2 kWh/m² o más | Satélite e historial |
| Corriente residual | `residual_current_ma` | 30 mA o más | Norma |
| Neutro–tierra | `neutral_earth_v` | Más de 10 V | Umbral de diseño (sin norma) |
| Disipador | `heatsink_temperature_c` | 60 °C o más durante 5 min (informativo) | Manual del equipo |
| Consumo de base | Mínimo de la demanda de 00:00 a 05:00 | +30 % y +100 W sobre la mediana de 14 noches, 3 noches seguidas | Historial propio |

Cuando una falla trae un código de baja tensión (Err10, Err12, Err14, Err62, Err64, Err66), el hallazgo cita la tensión mínima que midió el vatímetro en esa fase y en esos minutos.

## Referencias

- **Tensión:** CREG 024 de 2005, Anexo 1, num. 6.2.1.1: 90–110 % de la tensión nominal por más de un minuto ([texto](https://gestornormativo.creg.gov.co/gestor/entorno/docs/resolucion_creg_0024_2005.htm)). Aplicado a usuarios de nivel 1, 108–132 V ([Concepto CREG 6068 de 2025](https://gestornormativo.creg.gov.co/gestor/entorno/docs/concepto_creg_0006068_2025.htm)).
- **Desconexión de inversores (0,85 y 1,15 pu):** Acuerdo de Protecciones del CNO, tabla 14, para inversores de 0,25 MW o menos ([anexo](https://www.enel.com.co/content/dam/enel-co/español/personas/1-11-9-resolución-creg-030/Anexo_acuerdo1322_1_Requisitos-de-protecciones-para-la-conexion-de%20sis.pdf)).
- **Frecuencia:** Código de Operación, CREG 025 de 1995: 59,8–60,2 Hz ([Concepto CREG 2380 de 2010](https://gestornormativo.creg.gov.co/gestor/entorno/docs/concepto_creg_0002380_2010.htm)).
- **Códigos del inversor:** «SAJ Modbus Communication Protocol» v7.2, sección 4.5.1, para R6 17–50K y el mapa 0x6000 ([copia](https://github.com/wimb0/saj_modbus/blob/main/map-modbus-communication-protocol-saj-r5-r6-c6.pdf)). FaultMSG son tres palabras de 32 bits: 0x6014/15, 0x6016/17 y 0x6018/19. Se comprobó con los datos reales: cada Err12 («Phase2 Voltage Low») coincide con la tensión de L2 por debajo de 104 V en el vatímetro. Tabla en `unsua/sajfallas.py`.
- **Corriente residual:** IEC 62109-2, 4.8.3.5: un salto de 30 mA desconecta en 0,3 s.
- **Disipador:** el manual del R6 indica reducción de potencia entre 45 y 60 °C de ambiente. SAJ no publica un límite para el disipador, por eso la regla es informativa.
- **Puntaje robusto:** M = 0,6745 (x − mediana) / MAD, con |M| > 3,5 como valor atípico (Iglewicz y Hoaglin; [NIST](https://www.itl.nist.gov/div898/handbook/eda/section3/eda35h.htm)).
- **Consumo de base:** el mínimo nocturno como medida del consumo en reposo ([NRDC](https://www.nrdc.org/resources/home-idle-load-devices-wasting-huge-amounts-electricity-when-not-active-use)).
- **Alertas útiles:** cada alerta debe permitir actuar, sin avisar porque algo «parece raro» ([Google SRE](https://sre.google/sre-book/monitoring-distributed-systems/)). La agrupación en episodios, la duración mínima y la histéresis siguen las buenas prácticas de gestión de alarmas (ISA-18.2, EEMUA 191).

## Radiación satelital

La regla de producción pide a [Open-Meteo](https://open-meteo.com/en/docs/satellite-radiation-api) la radiación de cada día (`unsua/irradiancia.py`):

- **Ubicación:** las coordenadas viven en `data/ubicacion.json`, fuera de Git. Formato: `{"lat": 5.5, "lon": -73.4}`, y opcionalmente `"inclinacion"` y `"azimut"` (0° = sur, −90° = este) para pedir la radiación sobre el plano de los paneles. Se envían redondeadas a 2 decimales (~1 km), sin nombre ni dirección. Sin este archivo la regla queda sin evaluar.
- **Datos:** sobre América del Sur vienen de GOES-19 (desde abril de 2025, unos 20 minutos de retraso). Son CC BY 4.0, y el uso gratuito es solo no comercial (menos de 10.000 llamadas al día).
- **Días válidos:** cuentan los días con las horas de 08:00 a 16:00 completas. El satélite suele dejar sin dato la hora de las 06:00 (sol muy bajo); las horas de los extremos sin dato valen 0, con el mismo sesgo cada día.
- **Caché:** los días completos se guardan en `data/irradiancia.sqlite3` y no se vuelven a pedir. Hoy no se pide porque está incompleto. Si la consulta falla, la regla queda sin evaluar.
- **Precisión:** en montaña no está validada. Los estudios en zonas montañosas reportan un error horario del 27 al 50 %. Por eso solo se usa el total del día, como contraste e informativo.

## Para más adelante

- Base de demanda por hora de la semana, cuando haya 8 semanas o más.
- EWMA/CUSUM sobre el índice diario de producción.
- Suciedad y degradación con RdTools, cuando haya un año o más.
- Isolation Forest, solo como señal secundaria que nunca alerta sola.
