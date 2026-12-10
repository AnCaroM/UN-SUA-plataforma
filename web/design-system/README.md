# Sistema de diseño de UN-SUA

Esta carpeta es la referencia para todo lo que se añada a la interfaz de UN-SUA.
La versión navegable, con tokens, componentes en vivo, logotipos y reglas de
uso, está en <https://claude.ai/artifact/57b17re5Saa8hzDbn58GbF> (privada; se
comparte desde su menú Share).

La marca sale del kit `Logo/` del repositorio (ver `Logo/LEEME.md`). Los
componentes son propios de UN-SUA y están en `web/ui/`: `Button`, `FancyButton`,
`ButtonGroup`, `Badge`, `Alert`, `Divider`, `Input`, `Label`, `Hint`, `Table`,
`TabMenuVertical` (menú lateral) y `Chart` (`@/ui/chart`, sobre Recharts).

## Archivos

| Archivo | Qué contiene |
|---|---|
| `index.css` | Punto de entrada. Lo importa `app/layout.tsx`. |
| `base.css` | Escalas que usan los componentes: neutros, rojos de error, superficies y textos semánticos, tamaños de letra, radios y sombras de foco. |
| `tokens.css` | Colores de marca, neutros, tokens semánticos en claro y oscuro, series de gráficas, tipografía, radios y sombras. |
| `fonts.css`, `fonts/` | Inter variable (SIL OFL 1.1), la tipografía del logotipo. |
| `foundations.css` | Utilidades `vidrio` y `aparecer`, estilos de `body`, títulos, foco y tamaños táctiles. |
| `recipes.css` | Recetas `.unsua-*`: tarjeta, tarjeta destacada, pastilla de icono, banda de página, opción seleccionable, pestañas, sección, dato con explicación y valor que abre su histórico. |

Piezas de marca en React: `app/components/brand.tsx` (`Logo`, `Isotipo`,
`PageBand`), `app/components/stat-card.tsx` (`StatCard`),
`app/components/table.tsx` (reexporta `Table` de `web/ui`),
`app/components/theme.tsx` (`ThemeProvider`, `useTheme`, `ThemeToggle`) y
`app/components/history-chart.tsx` con `compare-picker.tsx` (gráfica de una o
varias líneas).

## Temas y personalización

- Hay dos temas: **claro** (fondo blanco) y **oscuro** (fondo negro). Los
  neutros son grises puros; el verde es para la marca y la acción, nunca para
  fondos.
- Cada persona elige Claro, Oscuro o Sistema en **Personalización** o con el
  botón de sol y luna del encabezado. Se guarda por navegador en la cookie
  `unsua-tema`; el servidor pinta `<html class="light|dark">` (sin clase sigue
  al sistema). Lógica en `lib/theme.ts`.
- `.light` y `.dark` también funcionan en un contenedor, para vistas previas de
  un tema dentro del otro. `tokens.css` tiene tres bloques: claro (`@theme`),
  oscuro (preferencia del sistema y `.dark`) y claro forzado (`.light`). **Un
  token nuevo que cambie en oscuro se añade en los tres.**
- El logotipo del menú (horizontal a color, a una tinta, isotipo o uno propio
  subido) y los textos de identidad (subtítulo, etiqueta, institución) se
  guardan para todas las personas en `data/branding/` (fuera de git). Lógica
  en `lib/branding-options.mjs` y `lib/branding-store.mjs`; API en
  `/api/branding`. Usa `logoSources(branding)` para pintar el logotipo; no
  escribas rutas de logo a mano.

Recursos estáticos: `public/assets/` (logos, iconos, fondos, redes, pictogramas)
y los iconos de aplicación en `app/` (`favicon.ico`, `icon.svg`,
`apple-icon.png`, `manifest.webmanifest`).

## Reglas

1. **Tokens, no hex.** En componentes usa las utilidades semánticas
   (`bg-bg-white-0`, `text-text-sub-600`, `ring-stroke-soft-200`,
   `text-primary-base`…). Los `unsua-*` (`bg-unsua-verde-oscuro`) son para
   piezas de marca.
2. **Un valor nuevo entra primero en `tokens.css`**, con su par en el tema
   oscuro (el bloque oscuro está dos veces: preferencia del sistema y `.dark`).
   Si lleva texto encima, comprueba 4,5:1 en ambos temas.
3. **Verde es acción y estado correcto; azul es el dato del panel; amarillo y
   naranja son el sol** y se usan poco. Nunca texto blanco sobre amarillo.
4. **Una acción principal por vista** (`Button variant="primary"` o
   `FancyButton`). El resto, `Button variant="basic"`.
5. **Tipografía:** solo Inter. Títulos y cifras `text-title-*` (700), etiquetas
   `text-label-*` (500), texto `text-paragraph-*` (400). Cifras con
   `tabular-nums`.
6. **Superficies:** página en `bg-bg-weak-25`, contenido en el marco
   (`rounded-frame shadow-card`), bloques en `.unsua-card`. Una sola
   `.unsua-card-feature` por vista. Para elegir entre pocas opciones visuales,
   `.unsua-option` con un radio nativo oculto.
7. **Estructura de una vista:** banda de página y, debajo, un módulo por
   sección (`Section`, en `app/components/section.tsx`): título, una frase que
   dice qué se ve, sus controles y su contenido. Entre secciones, `space-y-8`.
   Una vista con más de tres o cuatro secciones se reparte en pestañas
   (`.unsua-tabs`), como «Inversor SAJ»: Resumen, Vatímetro, Inversor y
   Descargas y equipo. Cada control va junto a lo que cambia (`PeriodBar` sobre
   la gráfica). La letra pequeña (cómo se calcula, límites del dato) va plegada
   en `Nota`, no en párrafos sueltos.
7b. **Tablas de mediciones:** `MeasurementTable` agrupa por tema, pone las
   mediciones de L1, L2 y L3 en una sola fila y hace de cada valor un botón
   (`.unsua-valor`) que lo lleva a la gráfica. Los grupos de diagnóstico van
   plegados.
8. **Gráficas:** usa `HistoryChart`. Un solo eje Y por gráfica: las series con
   otra unidad van en su propia gráfica debajo, con el mismo eje de tiempo. La
   principal usa `chart-1`; se pueden añadir hasta 3 más (`chart-2` a
   `chart-4`), y cada una conserva su color aunque se quiten otras. Esas cuatro
   se distinguen en cualquier combinación, también con daltonismo. Huecos sin
   unir. Con `zoomable` y un `title`, la gráfica trae su barra (`.unsua-grafica-*`
   en `recipes.css`): arrastrar acerca una zona, pellizcar o Ctrl + rueda
   acercan, «Mover», ‹ › y el navegador de abajo desplazan, doble clic o
   «Ver todo» restablecen; «Agrandar» usa la pantalla completa (o una capa fija
   donde el navegador no la permite) y «Descargar» guarda la vista como PNG o
   CSV. Teclado: + − acercan, ← → mueven, 0 restablece. La rueda sin
   modificador sigue desplazando la página.
9. **Iconos:** Remix de línea, importados directamente de `@remixicon/react`
   (licencia Apache 2.0).
10. **Texto:** español, de tú, frases cortas. «Sin dato» para un valor ausente.
    Horas con «· Bogotá». El nombre en texto es UN-SUA; el logotipo no se
    recompone.
11. **Ambos temas y móvil.** Revisa cada vista en claro, en oscuro y a 320,
    360, 768 y 1440 px; la página no se desplaza en horizontal. Reglas para
    pantallas pequeñas:
    - Por debajo de 1024 px el menú lateral se cambia por una barra superior
      con logotipo, tema y botón «Menú» (`MobileBar` en `app-shell.tsx`). Por
      debajo de 640 px el contenido ocupa todo el ancho, sin marco.
    - En pantallas táctiles (`pointer: coarse`), botones, pestañas, selectores
      y campos miden al menos 44 px y los campos usan letra de 16 px, para que
      iOS no amplíe la página (`foundations.css`). Un enlace con aspecto de
      botón lleva `.unsua-tactil`; un botón de solo icono, `.unsua-boton-icono`.
    - Las cifras van de dos en dos en el móvil (`StatCard`, `.unsua-dato`); el
      periodo es una rejilla de 3 × 2 (`.unsua-periodo`) y las pestañas ponen
      el icono sobre una etiqueta corta.
    - Las recetas `.unsua-*` no tienen capa y ganan a las utilidades de
      Tailwind: para ocultar una en el móvil, oculta su contenedor
      (`<span class="hidden sm:block">`), no la receta.

## Página de inicio

`/inicio` (`app/inicio/`) presenta UN-SUA sin el menú del panel: portada con
foto y lectura en vivo, el módulo fotovoltaico que se desarma al desplazarse
(explica una capa por turno, con un rótulo numerado junto a cada una), el
recorrido del dato en cuatro pasos y la instalación de Casablanca Muebles en
Tunja. Cada bloque dice una sola cosa y se separa del siguiente con
`--inicio-aire`; el texto de lectura va a 18 px. Su estilo está en `app/inicio/inicio.css` y usa los tokens
`--unsua-cielo-*`, `--unsua-modulo-*` y `--unsua-velo` de `tokens.css`. Las
páginas sin marco se declaran en `standalone` (`app/components/app-shell.tsx`).
Las fotos están en `public/assets/fotos/`, con autor y licencia en
`CREDITOS.md`; el pie de la página los cita. Solo `fachada-casablanca-tunja.webp`
es de Casablanca Muebles; las demás son de referencia. Las fotos y logos se
guardan una hora en el navegador: si cambias una y quieres que se vea al
instante, dale otro nombre de archivo.

## Añadir un módulo

Agrega la ruta en `app/<modulo>/page.tsx` y una entrada en `modules`
(`app/components/app-shell.tsx`) con `path`, `title`, `description` e `icon`.
El armazón pone el menú, la miga y la banda de página. Compón la vista con
`StatCard`, `.unsua-card`, `Table`, `Alert` y los botones del sistema.

## Decisiones tomadas al crear el sistema

- Los nueve colores `unsua-*` son los del kit. Los estados y el tema oscuro se
  derivaron de ellos. Los neutros son grises puros (se probó una rampa con
  tinte verde y se descartó: los fondos se veían verdes).
- `warning`, `away` y `error` usan tonos más oscuros que el naranja, el amarillo
  y el rojo de origen para poder leerse como texto.
- `information` es neutro: el Badge gris y la
  alerta informativa no son azules.
- Las series de gráficas se validaron para daltonismo y contraste en ambos
  temas, comparando todos los pares porque las líneas se cruzan. Con cinco
  colores no se lograba sin usar rojo (reservado para errores), por eso el
  máximo es cuatro líneas; `chart-5` queda solo para barras.
- La variante `dark:` de Tailwind sigue al sistema operativo, igual que los
  tokens (antes solo respondía a la clase `.dark`).
- Se retiró Season Mix (archivos de prueba) y se reemplazó por Inter.

## Curvas de demanda

La gráfica solicitada de demanda usa tokens `flow-import` (rojo), `flow-generation` (amarillo), `flow-export` (verde) y `flow-demand` (morado). Esta paleta específica no cambia la de comparación de variables. Importación y exportación tienen trazos distintos; los anchos conservan visibles las líneas coincidentes. Se mantienen los mismos ejes, temas, huecos y zoom de `HistoryChart`.

## Medidor

El módulo `/medidor` (`app/medidor/`) dibuja el medidor de EBSA: placa con tambores y disco de Ferraris visto de canto (convencional) o LCD con los registros 1.8.0 y 2.8.0 y LED de pulsos (bidireccional). Sus colores son los tokens `--unsua-medidor-*` de `tokens.css`, iguales en ambos temas porque representan un objeto físico; su estilo está en `app/medidor/medidor.css`. Cada cifra lleva su origen con `Origen` (`app/medidor/origen.tsx`): medidor físico, factura, comunicado por el SEC-C o calculado por UN-SUA. El movimiento sigue a la última muestra y se puede reducir o desactivar.

## Asistente

El módulo `/asistente` (`app/asistente/`) es una conversación con el agente de UN-SUA y no lleva banda de página (`band: false` en `app-shell.tsx`): el chat ocupa la vista en una sola columna centrada de 48 rem y su cabecera tiene el `h1`. Sin texto informativo a la vista: el alcance y la privacidad van en el botón (i) de la cabecera. La pantalla vacía saluda según la hora de Bogotá y ofrece chips pequeños (32 px de alto, 44 px de área táctil) con etiquetas cortas que envían la pregunta completa (`CHIPS` y `corto()` en `sugerencias.ts`); las preguntas para seguir usan el mismo chip. La respuesta va sin burbuja, como texto de lectura; solo el error lleva fondo. Cada respuesta se escribe palabra por palabra y queda en texto. Al terminar, si sus herramientas trajeron datos graficables, ofrece el chip «Ver en gráfica · …»; solo la muestra de una vez si la pregunta la pide («gráfica», «dibuja», «visualiza»). Abrirla no llama al modelo. Las gráficas y cifras salen de los **resultados de las herramientas** que consultó (`evidencia.tsx`), nunca del texto del modelo: lectura más reciente con el origen de la demanda (tokens `flow-*`), histórico en área con huecos sin unir y marcas en horas redondas, energía por día en barras (el día en curso más claro, los días sin dato vacíos) y comparación de dos periodos en barras horizontales (`chart-1` y `chart-2`). Las cifras con unidad del texto se resaltan. El autocompletado busca por comienzo de palabra, sin tildes, en el catálogo de preguntas y en las recientes de ese navegador; se maneja con ↑ ↓, Enter, Tab y Esc, y las recientes se abren al tocar el campo o con ↓, no cuando el foco vuelve solo tras una respuesta. La conversación se guarda en `sessionStorage` y las recientes en `localStorage`. Estilos en `app/asistente/asistente.css`; todo el movimiento se apaga con `prefers-reduced-motion`.

## Mascota

El sol del favicon aprobado es la mascota de la plataforma (`app/components/mascota.tsx`, `<Mascota estado size/>`). Sale del kit `Animaciones/` en dos capas de `public/mascota/` (unos 19 KB en total): los rayos, que se mueven, y el rostro, que nunca se mueve; el rostro lleva un disco blanco detrás para que los rasgos sean blancos en claro y en oscuro. Los estados y sus valores son los del kit: `reposo` (rayos respiran 0,8 %, 3,6 s), `escuchando` (1,8 % y 0,75°, 3,2 s), `pensando` (giran 360° en 8 s), `respondiendo` (pulsos de 2,6 %, 2,4 s), `listo` (destello de 4,5 %) y `error` (contracción de 3,2 %); `listo` y `error` se ven una vez y siguen en reposo. `quieta` la deja sin movimiento. En el asistente: la cabecera sigue la conversación (escucha mientras escribes, piensa mientras consulta, responde mientras aparece el texto, se ilumina al terminar), el saludo la muestra grande y cada respuesta la lleva como avatar; las anteriores quedan quietas. Todo el movimiento se apaga con `prefers-reduced-motion`.

## Inversor

`/inversor` (`components/saj-view.tsx`) va sin banda de página (`band: false`): arriba el `h1`, el estado de la conexión y «Actualizar»; debajo las pestañas. Sin párrafos que expliquen lo que ya dice el dato: el estado lleva una sola línea de qué pasa o qué hacer, y las cifras no llevan pie. La letra pequeña (cómo se calcula, qué incluye cada archivo, que las palabras de fallas no son un diagnóstico) va plegada con `Nota`. Si el periodo no tiene muestras del inversor, se ofrece «Ver las últimas 24 horas».

## Alertas

La pestaña «Alertas» de `/inversor` (`components/alertas-view.tsx`) muestra el detector de anomalías (`docs/anomalias.md`). Cada hallazgo lleva una insignia con icono y texto (`InsigniaSeveridad`): rojo «Alerta», naranja «Aviso» y gris «Informativo». El color nunca va solo. Los hallazgos se agrupan por día. Cada uno muestra su título, su hora y duración, su base (norma, código del equipo, historial propio o satélite) y el detalle con las cifras. Si el evento tiene una variable, lleva «Ver en gráfica», que abre la pestaña del equipo con ese rango. El periodo (7 o 30 días) y el nivel se eligen con botones `.unsua-periodo`. Las revisiones sin evaluar se dicen arriba con su motivo, y qué revisa cada regla va plegado en `Nota`. El Resumen lleva una tarjeta «Alertas · últimos 7 días» con el conteo y «Ver alertas», y el asistente muestra los tres hallazgos más recientes.

