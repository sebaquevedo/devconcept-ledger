#!/usr/bin/env python3
"""Servidor local del ledger: sirve el repo padre con cache desactivado.

La app vive en `devconcept-ledger/app/` pero necesita leer `clientes/` y `registro/`
del repo hermano, así que la raíz servida es el directorio padre.

  python tools/serve.py                 # http://127.0.0.1:8099/devconcept-ledger/app/
  python tools/serve.py --port 8080 --root ..

`python -m http.server` no manda cabeceras de caché y el navegador reusa el CSS/JS
viejo: eso deja la interfaz a medias después de un cambio. Acá todo va con
`Cache-Control: no-store`.
"""

from __future__ import annotations

import argparse
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Handler(SimpleHTTPRequestHandler):
    server_version = "ledger-serve/1"

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, fmt: str, *args) -> None:
        if "/app/" in (args[0] if args else ""):
            print(f"  {fmt % args}", file=sys.stderr, flush=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--root", default=str(ROOT.parent), help="raíz servida (por defecto el repo padre)")
    args = ap.parse_args()

    root = Path(args.root).resolve()
    if not (root / "registro").exists():
        print(f"ERROR: {root} no parece el repo padre (falta registro/)", file=sys.stderr)
        return 2

    handler = partial(Handler, directory=str(root))
    server = ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"sirviendo {root} en http://127.0.0.1:{args.port}/", flush=True)
    print(f"app: http://127.0.0.1:{args.port}/devconcept-ledger/app/", flush=True)
    print("sin caché · Ctrl+C para cortar", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\ncortado", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
