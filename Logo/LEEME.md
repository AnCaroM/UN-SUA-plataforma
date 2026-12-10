# UNSUA · Kit visual para página web

Identidad construida a partir del **último isotipo aprobado**: sol con rostro simple y gradiente suave, panel fotovoltaico azul, dos montículos verdes y hojas. Se incluye la marca de texto **UNSUA** en mayúsculas, diseñada con Inter ExtraBold y **convertida a contornos vectoriales**; no se incluyen archivos de fuentes.

## Estructura de carpetas
- `logos/`: isotipo transparente, marca horizontal, vertical, variantes para fondo oscuro, versiones monocromáticas, PNG y SVG.
- `iconos/`: favicon SVG/ICO/PNG de varios tamaños, Apple Touch Icon, iconos Android/PWA y versión maskable.
- `redes/`: Open Graph de 1200×630 y avatar cuadrado de 1024×1024.
- `fondos/`: banner hero 1920×960 en SVG, PNG y WebP, divisor ondulado y patrón de marca.
- `ui/`: 4 iconos vectoriales de uso web (monitorización, energía solar, sostenibilidad y eficiencia).
- `guia/`: hoja visual de referencia, paleta de colores, CSS de tokens, manifest y este archivo.

## Integración básica
Copia estas carpetas en `public/assets/` de tu proyecto.

```html
<link rel="icon" href="/assets/iconos/favicon.ico" sizes="any">
<link rel="icon" type="image/svg+xml" href="/assets/iconos/favicon.svg">
<link rel="apple-touch-icon" href="/assets/iconos/apple-touch-icon.png">
<link rel="manifest" href="/assets/guia/site.webmanifest">
<meta name="theme-color" content="#075735">
<meta property="og:image" content="https://TU-DOMINIO/assets/redes/unsua-open-graph.png">
<meta property="og:title" content="UNSUA">
<meta property="og:description" content="Monitoreo inteligente para un futuro más solar">
<img src="/assets/logos/unsua-horizontal-color.svg" alt="UNSUA" width="320" height="99">
```

Para encabezados sobre fondo verde oscuro usa `unsua-horizontal-fondo-oscuro.svg` (letras blancas). En fondos claros usa `unsua-horizontal-color.svg` (letras verdes). Para perfiles, PWA y favicon, utiliza los archivos de `iconos/` y `redes/` según el tamaño y contexto.

## Notas de producción
- Los SVG son **vectorizaciones por color** del logotipo aprobado; conservan las formas generales y los elementos del diseño, pero pueden presentar variaciones mínimas frente al PNG original de generación.
- Los recursos en `.png` tienen fondo **transparente** salvo las composiciones que necesitan fondo (Open Graph, fondo hero, avatar y variantes de app).
- Los gradientes del sol se han atenuado para mantener el estilo solicitado; los archivos SVG se pueden editar en Inkscape, Illustrator o Figma.
- El banner hero es ilustrativo, pensado para mostrar contenido HTML por encima a la izquierda. No contiene texto incrustado.
- El favicon 16–64 px es intencionalmente más simple que el isotipo original, para conservar legibilidad.
- Ajusta `https://TU-DOMINIO/` al publicar tu sitio.

## Original aprobado
Se conserva una copia exacta del logotipo seleccionado (`logos/unsua-isotipo-original-fondo-blanco.png`) y un recorte transparente (`logos/unsua-isotipo-original-transparente.png`). El SVG es una vectorización estilizada del original, por lo que puede tener diferencias muy pequeñas.
