# Feature — Ficha del cliente (mobile-first)

Repo: `devconcept-ledger`. Rama `main`. Fuente de datos: los `.md` del repo hermano `../registro` y `../clientes`.

## Specs

S1. Implementar el artboard `design/ledger/04-ficha-cliente-mobile.html` «en el stack real», usándolo como
especificación visual y **sin copiar su HTML**: «Use the artboard as the visual spec: map its parts to the
project's existing components and styles, and do not copy the artboard HTML verbatim.»

S2. Tokens desde el sistema de diseño: «Take colors, typography, spacing, radius and shadows from
design/system.md, the project's token source.»

S3. Stack congelado en el brief: sin framework ni `node_modules`; `tools/build_index.py` lee los `.md` y
emite `app/data.json`; la app es HTML/CSS/JS estático servido localmente.

S4. Solo lectura sobre el registro: «la app solo visualiza»; ninguna acción de escritura. Toda acción es
«pedir al agente que ejecute», con prompt copiable y vista previa del texto.

S5. Consolidación: «la informacion debe consolidarse en los md cuando se hagan cambios o se ejecute algo» —
por eso el chequeo `--check` falla si el índice dejó de coincidir con el registro.

## Tasks

| ID | Spec | Qué | Ruta | Commit |
|---|---|---|---|---|
| T1 | S4, S5 | Parser de tablas markdown + `data.json` + `--check` de deriva e invariantes | `tools/build_index.py` | W1 |
| T2 | S1, S2 | App estática: layout mobile-first, tokens, estados y prompts | `app/index.html`, `app/app.css`, `app/app.js` | W1 |
| T3 | S5 | Verificación: build idempotente, `--check` en verde, carga real servida | — | W1 |
| T4 | S1, S2 | Escritorio master–detail: panel de clientes + tabla de 10 columnas con scroll y folio fijo | `app/index.html`, `app/app.css`, `app/app.js` | W2 |

## Log

L1 — Pedido original: «Implement the design artboard design/ledger/04-ficha-cliente-mobile.html … Implement it
in the project's real stack … do not copy the artboard HTML verbatim … Report progress with the gentle_design
tool: action "handoff", target "ledger/04-ficha-cliente-mobile.html", status "in_progress" when you start;
status "implemented" when it is done, with previewUrl set to the running app's loopback URL».

L2 — Decisión de alcance: la primera rebanada entrega el pipeline (T1) y la ficha completa en una sola
pantalla (identidad, período, resumen plegable, boletas con acción, historial con sus dos vistas). Las hojas
de «cambiar de cliente» y «actualizar datos» del artboard quedan para T4, porque dependen de datos que hoy
existen para un solo cliente y de un contrato de escritura que la app no tiene.

L4 — Escritorio (artboard 02): el mismo documento sirve las dos vistas. Por debajo de 1080 px manda la
barra de marca y las tarjetas; desde 1080 px se oculta la barra, aparece el panel de clientes de 324 px
y las boletas pasan a tabla con scroll horizontal y columna de folio fija. Un solo `renderAll()` decide
con `matchMedia`, no dos páginas.

L3 — Decisión técnica: la app **no** usa `file://`; se sirve con `python -m http.server` desde el repo, porque
`fetch('data.json')` falla en `file://` y las rutas de archivo de las boletas necesitan un origen http.
