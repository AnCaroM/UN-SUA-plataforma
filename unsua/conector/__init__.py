"""Conector MCP de UN-SUA: consulta y registro desde Claude.

Expone los módulos que ya existen (inversor, vatímetro, alertas, medidor,
facturas y estimación) como herramientas MCP. No habla con
los equipos ni con la red: lee y escribe solo en las bases de `data/`.

- `servidor.py` arma el servidor y sus herramientas.
- `consultas.py` y `acciones.py` son las herramientas de lectura y de escritura.
- `acceso.py` valida el JWT de Cloudflare Access en el modo remoto.
- `registro.py` guarda cada acción con quién la hizo y el valor anterior.

Ver docs/mcp.md.
"""
