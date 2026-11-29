# Cola de pedidos

Un pedido es un archivo JSON en `queue/pending/`. El agente los drena, ejecuta y deja el
resultado; el pedido se mueve a `queue/done/`. No hay base de datos ni daemon obligatorio:
la cola es el sistema de archivos, así que cada ejecución queda auditable con `git diff`.

## Contrato

```json
{
  "id": "20261129-031012-a1b2",
  "createdAt": "2026-11-29T03:10:12-03:00",
  "source": "app",
  "kind": "verificar-sii",
  "summary": "Verificar la N°20 en el SII",
  "prompt": "texto exacto para el agente, autocontenido",
  "targets": { "folio": "0020", "periodo": "10/2026" },
  "consolidate": ["registro/boletas.md", "registro/evidencia/"],
  "humanStep": "clave-si-no-hay-sesion",
  "status": "pending",
  "result": null
}
```

| Campo | Regla |
|---|---|
| `kind` | uno de `verificar-sii`, `emitir-boleta`, `enviar-correo`, `resumen` |
| `prompt` | autocontenido: quien lo lea no necesita la app para ejecutarlo |
| `consolidate` | archivos del registro que deben quedar actualizados al terminar |
| `humanStep` | `null` si es enteramente automatizable; texto cuando hay un paso humano puntual (por ejemplo `clave-si-no-hay-sesion`). **No** significa que la tarea entera necesite una persona: ego-browser lo maneja el agente |
| `status` | `pending` → `claimed` → `done` \| `blocked` \| `failed` |
| `result` | lo escribe el agente: `{ "outcome", "note", "at", "evidence" }` |

## Ciclo

```bash
python tools/bridge.py            # puente local: la app encola por HTTP
python tools/run_queue.py list    # ver pendientes
python tools/run_queue.py claim   # tomar el más viejo y mostrarlo
python tools/run_queue.py done <id> --note "verificado: VIG" --evidence registro/evidencia/...
python tools/run_queue.py block <id> --note "necesita la Clave"
```

## Autorización

Escribir en la cola **autoriza la ejecución** (decisión del dueño, 2026-11-29). El agente ejecuta
solo: abre ego-browser, navega el SII, lee el estado y archiva la evidencia. Si el sitio pide la Clave
y no hay sesión viva, reutiliza el perfil del navegador cuando existe y, si no, hace el handoff
humano **solo para ese campo**. Si no hay nadie disponible, el pedido vuelve como `blocked` con el
motivo, nunca como éxito.

## Consolidación

Ningún pedido está terminado si el registro no quedó actualizado. `done` exige `--note` y, cuando
corresponde, `--evidence`; los archivos de `consolidate` son la lista de verificación, no una
sugerencia. La estructura de cada `.md` se respeta: filas de la tabla en su lugar y un bullet nuevo
en `## Notas`, nunca un reescrito del archivo.
