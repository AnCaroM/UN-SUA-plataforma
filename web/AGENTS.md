<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Sistema de diseño de UN-SUA

Antes de crear o cambiar interfaz, lee `design-system/README.md`: es la referencia para todo lo que se añada. Usa los tokens de `design-system/tokens.css`, los componentes de `web/ui` (`@/ui`) y las recetas `.unsua-*`; no escribas colores literales. Revisa cada cambio en tema claro, oscuro y a 400 px de ancho.
