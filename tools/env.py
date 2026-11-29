#!/usr/bin/env python3
"""Carga las credenciales locales del ledger desde `credenciales.local`.

El archivo vive al lado del repo y está en .gitignore. No se usa dotenv ni ninguna
dependencia: el formato es `CLAVE=valor`, con `#` para comentarios.

    from tools.env import load
    load()                        # lee credenciales.local del root del repo
    load("/otra/ruta/archivo")

Cada valor se expone en os.environ con su mismo nombre. Si el archivo no existe,
no falla: devuelve las claves que sí estaban en el entorno.
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT = ROOT / "credenciales.local"


def parse(path: Path) -> dict[str, str]:
    valores: dict[str, str] = {}
    if not path.exists():
        return valores
    for n, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError(f"{path}:{n}: se esperaba CLAVE=valor")
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            valores[key] = value
    return valores


def load(path: str | Path | None = None) -> dict[str, str]:
    valores = parse(Path(path) if path else DEFAULT)
    for key, value in valores.items():
        os.environ.setdefault(key, value)
    return valores


def get(key: str, default: str = "") -> str:
    if key not in os.environ:
        load()
    return os.environ.get(key, default)


def require(*keys: str) -> dict[str, str]:
    """Devuelve las claves pedidas; si falta alguna, explica cuál y dónde ponerla."""
    faltantes = [k for k in keys if not get(k)]
    if faltantes:
        raise SystemExit(
            "faltan credenciales: " + ", ".join(faltantes)
            + f"\n  completalas en {DEFAULT.name} (copiá credenciales.example)"
        )
    return {k: get(k) for k in keys}


if __name__ == "__main__":
    valores = load()
    if not valores:
        print(f"no encontré {DEFAULT.name} (copiá credenciales.example)")
    else:
        for key in valores:
            print(f"{key}=<{'definido' if valores[key] else 'vacío'}>")
