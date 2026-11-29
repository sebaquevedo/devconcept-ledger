# devconcept-ledger

App interna que muestra el registro de DevConcept como una vista: boletas, cobros y correspondencia.
Un solo usuario, solo lectura, corre local. No edita datos ni emite documentos.

## Estado

`En construcción` — repo recién inicializado. El diseño es el siguiente paso; no hay código de app todavía.

## Alcance (congelado en el brief)

- Ver de un vistazo: boleta, monto, estado comercial y estado tributario verificado en el SII.
- Ver cobros programados con su próxima ventana y días restantes.
- Ver si cada acción ya se comunicó al cliente, según `registro/correos.md`.
- Detectar pendientes: cobro por vencer, boleta sin verificación archivada, acción sin correo enviado.

Fuera de alcance en el MVP: editar datos, emitir o anular boletas, enviar correos, login, base de datos,
deploy público, IA dentro de la app.

## Layout esperado del checkout

Este repo consume, en local, el registro que vive en el repo de documentación. Ambos directorios van
hermanos:

```
devconcept/                    ← documentación y datos (registro/, clientes/)
└── devconcept-ledger/         ← este repo: app, tools, design
```

El índice se construye leyendo `../registro/*.md` y `../clientes/*/servicios.md`. Si esa ruta no
existe, el build falla con un mensaje explícito: los datos no se copian ni se simulan.

## Documentación del proyecto

Vive en el repo de documentación, para no duplicar la fuente:

- Brief (alcance, stack, riesgo, condiciones): `../docs/kickoff/registro-devconcept-brief.md`
- Guía de color institucional: `../docs/kickoff/registro-devconcept-color-guide.md`

## Cómo correrlo

```bash
python tools/build_index.py     # genera app/data.json desde el registro
python tools/bridge.py          # opcional: cola de pedidos para el agente
python tools/serve.py           # http://127.0.0.1:8099/devconcept-ledger/app/
```

`tools/serve.py` sirve el repo **padre** (la app necesita `clientes/` y `registro/`) y manda
`Cache-Control: no-store`: con `python -m http.server` el navegador reusa CSS y JS viejos y la
interfaz queda a medias después de un cambio.

## Principios

1. El agente es el único que escribe datos. La app lee.
2. El registro markdown es la única fuente de verdad; nada se duplica a mano.
3. Nada de credenciales en el repo, en el build ni en la app. El SII se consulta con intervención humana.
4. Si el índice y el registro no coinciden, el chequeo falla: la app nunca muestra un dato inventado.
