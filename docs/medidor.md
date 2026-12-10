# Medidor de EBSA

El módulo `/medidor` muestra el medidor de la frontera con EBSA, sus lecturas físicas y las facturas, junto a lo que mide el vatímetro del SEC-C. La lógica está en `unsua/medidor.py`, la API en `web/app/api/medidor/route.ts` y la vista en `web/app/medidor/`.

## Origen de cada cifra

| Origen | Qué es | Dónde se guarda |
|---|---|---|
| Medidor físico | Lo que una persona leyó en el medidor (fecha, hora y kWh) | `data/medidor.sqlite3`, tabla `lecturas` |
| Factura de EBSA | Periodo, lecturas, consumo, tarifa, cargos y total copiados de la factura | `data/medidor.sqlite3`, tabla `facturas` |
| Comunicado por el SEC-C | Potencia de importación, generación, exportación y demanda de la última muestra | `data/saj.sqlite3` (solo lectura) |
| Calculado por UN-SUA | Energía sumando cada muestra del vatímetro como un minuto completo (P × 60 s) | Caché por hora en `data/medidor.sqlite3`, tabla `energia_horas` |

Los minutos sin muestra no se completan. Cada acumulado lleva su cobertura (minutos con muestra / minutos del periodo). Si la cobertura es incompleta, la lectura real puede ser mayor que la estimada.

## Lectura estimada

Lectura estimada = última lectura física del medidor actual + energía importada que midió el vatímetro desde entonces.

- **Convencional, exportación sin confirmar** (valor inicial): se muestra el registro sin restar la exportación. Si hubo exportación, se indica aparte cuánto marcaría si el disco retrocede.
- **Convencional que retrocede**: se resta la exportación.
- **Convencional con bloqueo antirretorno**: la exportación no cambia el registro.
- **Bidireccional**: dos registros que solo avanzan, importación (OBIS 1.8.0) y exportación (2.8.0), cada uno desde su lectura física.

Cambiar el tipo de medidor, o marcar que EBSA instaló otro, crea un medidor nuevo. Las lecturas del anterior se conservan.

Una lectura mal copiada se corrige con «Editar» en el historial de Lecturas (acción `lectura` con su `id`): cambian su fecha, su valor y su nota, sigue siendo del medidor en que se registró y se valida igual que una nueva. La lectura estimada se recalcula desde la lectura corregida.

## El medidor instalado

La placa de la foto del 24 de noviembre de 2026 dice PAFAL, tipo C52: contador trifásico electromecánico de 1996, hecho en Polonia, con constante 112,5 rev/kWh. En el [programa de producción de MERA-PAFAL](https://delibra.bg.polsl.pl//Content/7217/Program%20produkcji.pdf), la letra «d» significa «licznik z blokadą ruchu wstecznego» (bloqueo de giro inverso), y el C52 se ofrecía con ella (C52d) y sin ella. Esta placa dice C52, sin «d». Es un indicio de que el disco podría retroceder al exportar, pero no se ha confirmado. El catálogo es de 1987 y este medidor es una versión de exportación. Por eso el valor inicial es «sin confirmar».

Hay dos formas de confirmarlo:
- mirar el disco mientras el panel muestra exportación;
- comparar dos lecturas físicas con la importación y la exportación medidas entre ellas (pestaña Lecturas).

## Animación

- El dibujo se mueve con la **última muestra** del vatímetro (una por minuto), no con una medición continua.
- Avanza con la importación. Con exportación, avanza el registro 2.8.0 si el medidor es bidireccional. Si es convencional, el disco retrocede o se queda quieto según su configuración, y queda quieto si eso está sin confirmar.
- Se detiene con un intercambio menor de 20 W, que es un umbral de visualización de UN-SUA. También se detiene si la muestra tiene más de 3 minutos.
- La velocidad es proporcional a la potencia (1 kW ≈ una vuelta cada 3 s), no la del disco real.
- Movimiento normal, reducido o desactivado, por navegador. Si el sistema pide reducir el movimiento, empieza desactivado.

## Facturas y ahorro

- Ahorro estimado = autoconsumo medido en el periodo × tarifa por kWh de esa factura. Autoconsumo = generación − exportación, muestra por muestra.
- No incluye cargos fijos, contribuciones, subsidios ni otros cargos. Tampoco asigna valor a la exportación: solo cuenta el valor reconocido por excedentes si una factura lo registra (Resolución CREG 174 de 2021, artículos 25 y 26).
- El periodo aún sin facturar usa la tarifa de la última factura, y así se indica.
- No se extrapola a los minutos sin muestra.
- La diferencia entre dos facturas no se atribuye a los paneles.

## Próxima factura estimada

El asistente responde «¿en cuánto me va a llegar la factura?» con `unsua/estimacion.py` (herramienta `estimate_bill`). Es una estimación de UN-SUA, no lo que cobrará EBSA, y siempre dice sus supuestos:

- **Periodo:** desde la lectura de la última factura registrada hasta 30 días después, o hasta la fecha de lectura que se indique.
- **Consumo ya hecho:** la lectura física más reciente menos la lectura con que cerró la factura. Si el SEC-C cubrió el 95 % o más del tiempo desde esa lectura, se suma lo que importó desde entonces.
- **Consumo por venir:** kWh por día de las lecturas físicas (3 días o más); si no hay, la mediana de los días completos del SEC-C de las últimas dos semanas. El rango usa los cuartiles de esos días (hacen falta 5).
- **Valor:** kWh × tarifa de la última factura. Los cargos fijos y «otros» se repiten igual; contribución y subsidio guardan su porcentaje de la energía; lo que la factura registrada no desglosa (total − energía − cargos) se repite igual.
- **No se proyectan** los demás cargos «según el consumo», como las penalizaciones: dependen de reglas de EBSA que UN-SUA no conoce. Se listan con su valor en la última factura y con el total «si se repitiera».
- No descuenta excedentes. La tarifa cambia cada mes.

## Operación

```bash
.venv/bin/python -m unsua.medidor overview     # lo que ve el panel, en JSON
.venv/bin/python -m unsua.estimacion           # próxima factura estimada, en JSON
.venv/bin/python -m pytest -q tests/test_medidor.py
```

La caché por hora guarda solo horas cerradas. Cambia de versión si cambia el decodificador del vatímetro (`demand.decode_power` o `demand.enrich`). Tras un cambio así, cada consulta recalcula como máximo dos semanas de horas. Mientras tanto, el panel muestra «Calculando acumulados» y no da cifras de energía.

`data/medidor.sqlite3` contiene registros escritos a mano: consérvalo en las copias de seguridad junto con `saj.sqlite3`.
