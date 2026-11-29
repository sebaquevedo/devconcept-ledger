#!/usr/bin/env python3
"""Falla si aparece una credencial en el repositorio o en el registro.

La Clave Tributaria del SII no se guarda acá — ni en el repo, ni en el registro markdown,
ni en un fixture. Este chequeo es la barrera: si algo se filtró, el build falla.

  python tools/check_no_secrets.py            # repo + registro
  python tools/check_no_secrets.py --quiet    # solo código de salida
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT.parent / "registro"
CLIENTS = ROOT.parent / "clientes"

CODE_SUFFIXES = {".md", ".py", ".js", ".html", ".css", ".json", ".txt", ".yml", ".yaml", ".toml", ".env"}
SKIP_DIRS = {".git", "node_modules", "__pycache__", "queue", "app/assets"}

# nombres de archivo que jamás deben existir en el proyecto
FORBIDDEN_NAMES = re.compile(r"(^|/)(\.env(\..*)?|secrets?\.(json|ya?ml|txt)|clave[^/]*\.(txt|json|ya?ml)|credentials?\.(json|ya?ml))$", re.I)

# asignaciones con pinta de credencial (no matchea documentación como input[name=clave])
ASSIGNMENTS = [
    re.compile(r"""(?i)\b(clave|contraseña|password|passwd|pass|secret|token|api[_-]?\s?key|apikey|usuario)\b\s*[:=]\s*["']([^"'\s]{6,})["']"""),
    re.compile(r"""(?i)\b(clave|contraseña|password|passwd|pass|secret|token|api[_-]?\s?key|apikey|usuario)\b\s*[:=]\s*(?!null|None|false|true|\$|{|\[)([^\s"'#]{6,})"""),
]

# cadenas que sí son legítimas en este repo
ALLOW = [
    re.compile(r"input\[name=clave\]"),
    re.compile(r"input\[name=rutcntr\]"),
    re.compile(r"(?i)clave tributaria"),
    re.compile(r"(?i)handoff"),
    re.compile(r"(?i)secretos? no|no guardes|nunca"),
]


def looks_like_secret(value: str) -> bool:
    if len(value) < 6:
        return False
    if value.startswith(("{", "[", "$", "<", "`")):
        return False
    value = value.strip(' .,;:)]}`<>«»')
    if value.lower() in {
        "clave", "password", "value", "string", "text", "password-field",
        "valor", "ejemplo", "tu-clave", "tu_api_key", "xxx", "<valor>",
    }:
        return False
    return bool(re.search(r"[A-Za-z0-9]", value))


def scan_file(path: Path) -> list[str]:
    """Busca asignaciones con pinta de credencial. Las menciones documentales no cuentan:
    lo que importa es que haya un valor al lado de un nombre de secreto."""
    hits: list[str] = []
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return hits
    for n, line in enumerate(text.splitlines(), 1):
        # selectores y placeholders de HTML/JS no son credenciales
        if re.search(r"input\[|type=\"password\"|name=['\"]clave", line):
            continue
        for pattern in ASSIGNMENTS:
            for m in pattern.finditer(line):
                if looks_like_secret(m.group(2)):
                    hits.append(f"{path}:{n}: posible credencial en «{m.group(1)}»")
    return hits


def loose_parent_files() -> list[Path]:
    """Archivos sueltos en la raíz del repo padre: es donde aparece un .txt con secretos."""
    out = []
    for path in ROOT.parent.glob("*"):
        if not path.is_file():
            continue
        if path.suffix.lower() in CODE_SUFFIXES or path.suffix.lower() in {".txt", ".env"}:
            out.append(path)
    return out


def walk(base: Path) -> list[Path]:
    if not base.exists():
        return []
    out = []
    for path in base.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.name in {"credenciales.local"}:
            continue  # el archivo de credenciales locales es el lugar permitido
        if path.suffix.lower() not in CODE_SUFFIXES:
            continue
        out.append(path)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    problems: list[str] = []
    files = walk(ROOT) + walk(REGISTRY) + walk(CLIENTS) + loose_parent_files()

    for path in files:
        rel = path.relative_to(ROOT) if ROOT in path.parents or path == ROOT else path
        if FORBIDDEN_NAMES.search(str(rel).replace("\\", "/")):
            problems.append(f"{rel}: nombre de archivo prohibido (credenciales)")
        problems.extend(scan_file(path))

    if problems:
        print("CREDENCIAL EN EL PROYECTO — no se permite:", file=sys.stderr)
        for p in problems:
            print("  " + p, file=sys.stderr)
        print("\nLa Clave Tributaria se escribe a mano en el handoff. Si necesitás automatizar el login,"
              "\nusá el gestor de secretos del sistema o una API de facturación; nunca el repositorio.",
              file=sys.stderr)
        return 1

    if not args.quiet:
        print(f"ok · {len(files)} archivos revisados, ninguna credencial")
    return 0


if __name__ == "__main__":
    sys.exit(main())
