#!/usr/bin/env python3
"""Drenaje de la cola de pedidos.

  python tools/run_queue.py list
  python tools/run_queue.py claim                 # toma el más viejo y lo marca claimed
  python tools/run_queue.py done <id> --note "..." [--evidence ruta]
  python tools/run_queue.py block <id> --note "..."
  python tools/run_queue.py fail <id> --note "..."

`claim` no ejecuta: imprime el pedido para que lo ejecute el agente (o una persona) y deja
constancia de que fue tomado. `done` exige nota y avisa si algún archivo de `consolidate`
quedó sin tocar, porque un pedido sin consolidar no está terminado.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
PENDING = ROOT / "queue" / "pending"
DONE = ROOT / "queue" / "done"


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def save(path: Path, task: dict) -> None:
    path.write_text(json.dumps(task, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def pending_files() -> list[Path]:
    if not PENDING.exists():
        return []
    return sorted(PENDING.glob("*.json"), key=lambda p: p.stat().st_mtime)


def find(task_id: str) -> Path:
    hit = list(PENDING.glob(f"{task_id}*.json")) + list(DONE.glob(f"{task_id}*.json"))
    if not hit:
        raise SystemExit(f"no encuentro el pedido {task_id} (miré pending/ y done/)")
    return hit[0]


def show(task: dict) -> None:
    print(f"  id          {task['id']}")
    print(f"  creado      {task['createdAt']}")
    print(f"  tipo        {task['kind']}")
    print(f"  resumen     {task['summary']}")
    step = task.get("humanStep") or task.get("requiresHuman")
    print(f"  paso humano {'solo: ' + str(step) if step else 'ninguno, ejecutable por el agente'}")
    if task.get("targets"):
        print(f"  objetivos   {json.dumps(task['targets'], ensure_ascii=False)}")
    if task.get("consolidate"):
        print(f"  consolidar  {', '.join(task['consolidate'])}")
    print("  prompt:")
    for line in task["prompt"].splitlines() or [""]:
        print(f"    {line}")


def cmd_list(_args) -> int:
    files = pending_files()
    if not files:
        print("cola vacía")
        return 0
    for path in files:
        t = load(path)
        flag = " ·paso humano" if t.get("humanStep") else ""
        print(f"{t['id']}  {t['status']:<8} {t['kind']:<14} {t['summary'][:52]}{flag}")
    print(f"\n{len(files)} pendiente(s)")
    return 0


def cmd_claim(_args) -> int:
    files = pending_files()
    if not files:
        print("cola vacía")
        return 0
    path = files[0]
    task = load(path)
    task["status"] = "claimed"
    task.setdefault("result", None)
    task["claimedAt"] = now()
    save(path, task)
    print(f"tomado {task['id']}\n")
    show(task)
    if task.get("humanStep"):
        step = str(task["humanStep"])
        print("")
        print("PASO HUMANO: " + step + " — solo ese campo, no la tarea entera.")
        print("  1) probá si el perfil de ego-browser ya tiene sesión abierta (no hace falta nadie)")
        print("  2) si el sitio pide la Clave, hacé el handoff y esperá a la persona")
        print("  3) si no hay nadie: python tools/run_queue.py block " + task["id"] + " --note \"necesita la Clave\"")
    print(f"\nal terminar: python tools/run_queue.py done {task['id']} --note \"...\" [--evidence ruta]")
    return 0


def dirty_files(paths: list[str]) -> list[str]:
    """Archivos de consolidación que siguen igual que en HEAD."""
    if not paths:
        return []
    try:
        out = subprocess.run(
            ["git", "status", "--porcelain", "--", *paths],
            cwd=ROOT, capture_output=True, text=True, check=False,
        )
    except FileNotFoundError:
        return []
    if out.returncode != 0:
        return []
    changed = {line[3:].strip() for line in out.stdout.splitlines() if line.strip()}
    return [p for p in paths if not any(p.endswith(c) or c.endswith(p) for c in changed)]


def finish(task_id: str, outcome: str, note: str, evidence: str | None) -> int:
    path = find(task_id)
    task = load(path)
    if not note.strip():
        raise SystemExit("--note es obligatorio: un pedido sin nota no se puede auditar")
    task["status"] = outcome
    task["result"] = {"outcome": outcome, "note": note.strip(), "at": now(), "evidence": evidence}
    DONE.mkdir(parents=True, exist_ok=True)
    target = DONE / path.name
    save(target, task)
    if path.parent == PENDING:
        path.unlink()

    print(f"{task['id']} → {outcome}")
    left = dirty_files(task.get("consolidate") or [])
    if left and outcome == "done":
        print("\nOJO: sin cambios detectados en:", ", ".join(left))
        print("Un pedido no está terminado si el registro no quedó actualizado.")
        return 1
    return 0


def cmd_done(args) -> int:
    return finish(args.id, "done", args.note, args.evidence)


def cmd_block(args) -> int:
    return finish(args.id, "blocked", args.note, None)


def cmd_fail(args) -> int:
    return finish(args.id, "failed", args.note, None)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list").set_defaults(fn=cmd_list)
    sub.add_parser("claim").set_defaults(fn=cmd_claim)

    for name, fn in (("done", cmd_done), ("block", cmd_block), ("fail", cmd_fail)):
        p = sub.add_parser(name)
        p.add_argument("id")
        p.add_argument("--note", required=True)
        p.add_argument("--evidence")
        p.set_defaults(fn=fn)

    args = ap.parse_args()
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
