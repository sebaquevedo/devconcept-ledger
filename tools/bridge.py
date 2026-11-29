#!/usr/bin/env python3
"""Puente local: recibe pedidos de la app y los escribe en la cola.

El navegador no puede escribir archivos, así que la app hace POST acá y este proceso
—stdlib pura, sin dependencias— valida el pedido y lo deja en `queue/pending/`.

  python tools/bridge.py            # escucha en 127.0.0.1:8760
  python tools/bridge.py --port 9000 --origin http://127.0.0.1:8099

Solo acepta loopback. No ejecuta nada: escribe archivos.
"""

from __future__ import annotations

import argparse
import json
import re
import secrets
import sys
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QUEUE = ROOT / "queue" / "pending"

KINDS = {"verificar-sii", "emitir-boleta", "enviar-correo", "actualizar-datos", "resumen"}
LIMITS = {"summary": 160, "prompt": 4000, "kind": 40, "humanStep": 120}
ALLOWED_ORIGIN = ""


def now() -> datetime:
    return datetime.now().astimezone()


def task_id(ts: datetime) -> str:
    return f"{ts:%Y%m%d-%H%M%S}-{secrets.token_hex(2)}"


def validate(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("el pedido debe ser un objeto JSON")

    kind = str(payload.get("kind", "")).strip()
    if kind not in KINDS:
        raise ValueError(f"kind inválido: {kind!r}; permitidos: {sorted(KINDS)}")

    summary = str(payload.get("summary", "")).strip()
    prompt = str(payload.get("prompt", "")).strip()
    if not summary or not prompt:
        raise ValueError("summary y prompt son obligatorios")
    for field, limit in LIMITS.items():
        if len(str(payload.get(field, ""))) > limit:
            raise ValueError(f"{field} supera {limit} caracteres")

    targets = payload.get("targets") or {}
    if not isinstance(targets, dict):
        raise ValueError("targets debe ser un objeto")
    consolidate = payload.get("consolidate") or []
    if not isinstance(consolidate, list) or not all(isinstance(c, str) for c in consolidate):
        raise ValueError("consolidate debe ser una lista de rutas")
    for path in consolidate:
        if re.match(r"^([a-zA-Z]:|/|\\)", path) or ".." in path:
            raise ValueError(f"consolidate no admite rutas absolutas ni '..': {path}")

    ts = now()
    return {
        "id": task_id(ts),
        "createdAt": ts.isoformat(timespec="seconds"),
        "source": "app",
        "kind": kind,
        "summary": summary,
        "prompt": prompt,
        "targets": targets,
        "consolidate": consolidate,
        "humanStep": (str(payload.get("humanStep")).strip() if payload.get("humanStep") else None),
        "status": "pending",
        "result": None,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "ledger-bridge/1"
    protocol_version = "HTTP/1.1"

    def _headers(self, code: int, ctype: str = "application/json; charset=utf-8") -> None:
        self.send_response(code)
        if code != 204:
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        if ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def _json(self, code: int, body: dict) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        if ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._headers(204)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.rstrip("/") == "/health":
            pending = len(list(QUEUE.glob("*.json"))) if QUEUE.exists() else 0
            self._json(200, {"ok": True, "pending": pending, "root": str(ROOT)})
            return
        self._json(404, {"ok": False, "error": "ruta desconocida"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path.rstrip("/") != "/tasks":
            self._json(404, {"ok": False, "error": "ruta desconocida"})
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 64 * 1024:
            self._json(400, {"ok": False, "error": "cuerpo vacío o demasiado grande"})
            return
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except UnicodeDecodeError:
            self._json(400, {"ok": False, "error": "el cuerpo no es UTF-8 válido (¿la consola lo reescribió?)"})
            return
        except json.JSONDecodeError as exc:
            self._json(400, {"ok": False, "error": f"JSON inválido: {exc.msg} en la posición {exc.pos}"})
            return
        try:
            task = validate(payload)
        except ValueError as exc:
            self._json(400, {"ok": False, "error": str(exc)})
            return

        QUEUE.mkdir(parents=True, exist_ok=True)
        path = QUEUE / f"{task['id']}.json"
        path.write_text(json.dumps(task, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        self._json(201, {"ok": True, "id": task["id"], "file": str(path.relative_to(ROOT))})

    def log_message(self, fmt: str, *args) -> None:  # ordenado y con hora local
        stamp = now().strftime("%H:%M:%S")
        print(f"[{stamp}] {fmt % args}", file=sys.stderr, flush=True)


def main() -> int:
    global ALLOWED_ORIGIN
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8760)
    ap.add_argument("--origin", default="*", help="origen permitido para CORS (por defecto *)")
    args = ap.parse_args()
    ALLOWED_ORIGIN = args.origin

    QUEUE.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"puente en http://127.0.0.1:{args.port} · cola en {QUEUE.relative_to(ROOT)} · origen {ALLOWED_ORIGIN}", flush=True)
    print("Ctrl+C para cortar", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\ncortado", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
