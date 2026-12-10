# Facturas EBSA

El módulo `/facturas` registra las facturas de EBSA a mano, en un formulario con la misma forma que la factura impresa: encabezado con cuenta, documento equivalente y mes de servicio; cliente; datos de consumo con el histórico; lecturas activa y reactiva; datos técnicos; la línea ACTIVA; los componentes del costo unitario; indicadores de calidad, FOES e información comercial; detalle de la factura, gestión de cartera y conceptos externos; totales, pago y cupón.

No se interpreta nada con IA ni con servicios externos. La lógica está en `unsua/facturas.py`, la API en `web/app/api/facturas/` y la vista en `web/app/facturas/`.

## Qué se guarda

| Dónde | Qué |
| --- | --- |
| `data/facturas.sqlite3`, tabla `facturas` | Los datos copiados de cada factura (JSON con la forma de la factura) y columnas para ordenar: mes, periodo, consumo y total |
| `data/facturas.sqlite3`, tabla `cambios` | La versión anterior de una factura cada vez que se edita |
| `data/facturas.sqlite3`, tabla `archivos` + `data/facturas-archivos/` | Los originales opcionales (PDF, JPG, PNG, WebP o HEIC, hasta 8 MB y 10 por factura), con su sha256 como nombre de archivo |

La base y los archivos se crean con permisos solo para el usuario del servicio. El tipo de un original se decide por su contenido, no por su nombre.

Para guardar se exige lo mínimo: mes de servicio, periodo, consumo y total a pagar. El resto puede quedar vacío.

## Comprobaciones

`web/app/facturas/comprobaciones.ts` revisa, sin cambiar los datos:

- periodo y días; si abarca dos meses, se compara por kWh/día en vez de asignarlo entero a un mes;
- lecturas: (actual − anterior) × factor = consumo del mes;
- G + T + D + CV + PR + R + CF = CU, y valor unitario = CU;
- consumo × valor unitario = valor venta; porcentaje × valor venta = subsidio o contribución;
- el detalle suma el total del periodo; periodo + cartera + externos = total a pagar;
- orden de fechas de generación, pago oportuno y suspensión;
- continuidad con la factura anterior: su «hasta» es el «desde» y su lectura actual es la lectura anterior.

Antes de guardar, `unsua/facturas.py` busca duplicados: el mismo documento equivalente, o la misma cuenta con el mismo periodo o el mismo mes de servicio.

## La factura siguiente

Desde la segunda factura (`siguiente()` en `web/app/facturas/modelo.ts`):

- **Igual que la anterior** (en azul): cuenta, cliente, datos técnicos, factor, tipos de liquidación y lectura, porcentaje y kWh subsidiados, meta de consumo, base IVA e IVA, y los nombres de las líneas del detalle y de los conceptos externos.
- **Encadenados** (en azul): lectura anterior = lectura actual de la anterior; periodo desde = «hasta» de la anterior; mes de servicio = el siguiente; el histórico se corre un mes y la barra del mes anterior es su consumo facturado.
- **Propuestos** (en gris punteado): consumo del mes, total consumo, valor venta, contribución, las líneas «Valor factura periodo» y «CONTRIBUCIONES» y el total del periodo, calculados con lo que se escribe. Escribir encima los convierte en dato copiado.
- **Se escriben cada mes** (en amarillo): documento, periodo hasta, fecha de generación, lectura actual, valor unitario y componentes, valores del detalle y de los externos, último pago, fechas de pago y total a pagar.

Los valores en pesos y las fechas de pago nunca se copian de la anterior, ni se supone que la factura anterior se pagó.

Un borrador sin guardar se conserva en el navegador (`localStorage`) hasta guardarlo o descartarlo.
