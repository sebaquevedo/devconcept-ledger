#!/usr/bin/env python3
"""Pide al modelo los pedidos pendientes del registro y, si se quiere, los encola.

  python tools/plan.py                 # solo imprime las tareas
  python tools/plan.py --enqueue       # además las manda al puente (queue/pending)

Lee `credenciales.local` (LLM_BASE_URL, LLM_MODEL, LLM_API_KEY) y `app/data.json`.
El modelo devuelve JSON; acá se valida contra los `kind` que acepta la cola antes de
tocar nada: si no cumple, no se encola.

El modelo es el mismo que usa la sesión de Pi: hoy `deepseek-v4-1-flash-1017`
servido por la plataforma de Mistral.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from env import DEFAULT as CREDS, get, load  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "app" / "data.json"
KINDS = {"verificar-sii", "emitir-boleta", "enviar-correo", "resumen"}
BRIDGE = "http://127.0.0.1:" + (get("LEDGER_BRIDGE_PORT") or "8760")

ESQUEMA = (
    'Devolvé SOLO JSON: {"tasks":[{"kind":"verificar-sii|emitir-boleta|enviar-correo|resumen",'
    '"summary":"<=100 caracteres","targets":{"folio":"o null"},'
    '"humanStep":"clave-si-no-hay-sesion o null","prompt":"instrucción autocontenida para el agente",'
    '"why":"<=60 caracteres"}]}. No inventes folios ni montos: si falta el folio, null.'
)


def contexto(data: dict) -> dict:
    return {
        "hoy": data["generadoEl"][:10],
        "cliente": data["cliente"]["nombre"],
        "boletas": [{k: b[k] for k in ("folio", "fecha", "servicio", "bruto", "liquido", "estado")} for b in data["boletas"]],
        "cobros": [{k: c[k] for k in ("servicio", "proximaVentana", "estado")} for c in data["cobros"]],
    }


def pedir(ctx: dict) -> dict:
    clave = get("LLM_API_KEY")
    if not clave:
        raise SystemExit(f"falta LLM_API_KEY en {CREDS.name} (copiá credenciales.example)")
    base = (get("LLM_BASE_URL") or "https://api.mistral.ai/v1").rstrip("/")
    modelo = get("LLM_MODEL") or "deepseek-v4-1-flash-1017"

    cuerpo = json.dumps({
        "model": modelo,
        "messages": [{"role": "user", "content": "Planificador del registro de boletas de DevConcept.\n" + ESQUEMA + "\nDATOS:\n" + json.dumps(ctx, ensure_ascii=False)}],
        "temperature": 0,
        "max_tokens": 1600,  # 700 trunca el JSON cuando el prompt de cada tarea es largo
        "response_format": {"type": "json_object"},
    }).encode("utf-8")

    req = urllib.request.Request(
        base + "/chat/completions", data=cuerpo,
        headers={"Authorization": "Bearer " + clave, "Content-Type": "application/json"}, method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as res:
        payload = json.loads(res.read().decode("utf-8"))
    salida = payload["choices"][0]["message"]["content"]
    plan = json.loads(salida)
    validar(plan)
    return {"model": payload.get("model"), "tokens": payload.get("usage", {}).get("total_tokens"), "tasks": plan["tasks"]}


def validar(plan: dict) -> None:
    if not isinstance(plan.get("tasks"), list):
        raise SystemExit("el modelo no devolvió una lista de tareas")
    for n, t in enumerate(plan["tasks"], 1):
        if t.get("kind") not in KINDS:
            raise SystemExit(f"tarea {n}: kind inválido {t.get('kind')!r}")
        if not str(t.get("summary") or "").strip():
            raise SystemExit(f"tarea {n}: falta summary")
        if not str(t.get("prompt") or "").strip():
            raise SystemExit(f"tarea {n}: falta prompt (la cola lo exige)")


def encolar(tareas: list[dict]) -> list[str]:
    ids = []
    for t in tareas:
        cuerpo = json.dumps({
            "kind": t["kind"],
            "summary": t["summary"][:160],
            "prompt": t["prompt"][:4000],
            "targets": t.get("targets") or {},
            "consolidate": [],
            "humanStep": t.get("humanStep"),
        }, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(BRIDGE + "/tasks", data=cuerpo,
                                     headers={"Content-Type": "application/json; charset=utf-8"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                ids.append(json.loads(res.read().decode("utf-8"))["id"])
        except Exception as exc:  # puente apagado o rechazo
            print(f"  no se pudo encolar «{t['summary'][:40]}»: {type(exc).__name__}", file=sys.stderr)
    return ids


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--enqueue", action="store_true", help="manda las tareas al puente")
    args = ap.parse_args()

    load()
    if not DATA.exists():
        raise SystemExit("falta app/data.json: corré python tools/build_index.py")

    plan = pedir(contexto(json.loads(DATA.read_text(encoding="utf-8"))))
    print(f"modelo {plan['model']} · {plan['tokens']} tokens · {len(plan['tasks'])} tarea(s)")
    for t in plan["tasks"]:
        paso = t.get("humanStep")
        print(f"  · {t['kind']:<14} {t['summary'][:64]}")
        print(f"    folio {(t.get('targets') or {}).get('folio') or '—'} · paso humano {paso or 'ninguno'} · {t.get('why', '')}")

    if args.enqueue:
        ids = encolar(plan["tasks"])
        print(f"encoladas {len(ids)}: {', '.join(ids) if ids else 'ninguna (¿puente apagado?)'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
