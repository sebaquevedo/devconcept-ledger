#!/usr/bin/env python3
"""Build `app/data.json` from the markdown registry and validate it.

The registry lives in the sibling docs repository:
  ../registro/boletas.md, ../registro/cobros-programados.md, ../registro/correos.md
  ../clientes/<slug>/cliente.md, ../clientes/<slug>/servicios.md

The registry is the only source of truth. This script never invents a value: anything it
cannot read is emitted as null so the app renders "s/d".

Usage:
  python tools/build_index.py            # write app/data.json
  python tools/build_index.py --check    # fail if the file on disk drifted or invariants break
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import date, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "app" / "data.json"
REG = ROOT.parent / "registro"
CLIENTS = ROOT.parent / "clientes"
CLIENT_SLUG = "open-wellness-spa"

MONEY = re.compile(r"^[\d.]+$")


def table_after(text: str, heading: str | None = None) -> list[dict[str, str]]:
    """First markdown table of the section (or of the file when heading is None)."""
    start = 0
    if heading:
        marker = text.find(heading)
        if marker == -1:
            return []
        start = marker
    lines = text[start:].splitlines()
    rows: list[str] = []
    for line in lines:
        if line.strip().startswith("|"):
            rows.append(line)
        elif rows:
            break
    if len(rows) < 3:
        return []
    header = [c.strip() for c in rows[0].strip().strip("|").split("|")]
    out = []
    for line in rows[2:]:
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != len(header):
            continue
        out.append({h: clean(c) for h, c in zip(header, cells)})
    return out


DASHES = {"—", "-", "–", ""}


def clean(cell: str) -> str:
    """Strip markdown noise: backticks, bold and emphasis."""
    cell = cell.replace("**", "").replace("`", "")
    cell = re.sub(r"^\*(.*)\*$", r"\1", cell)
    return cell.strip()


def optional(cell: str | None) -> str | None:
    """A dash or an 's/d' placeholder is a missing value, never a value."""
    if cell is None:
        return None
    v = clean(cell)
    if v in DASHES or v.lower().startswith("s/d"):
        return None
    return v


def money(value: str) -> int | None:
    v = clean(value)
    if not MONEY.match(v):
        return None
    return int(v.replace(".", ""))


def iso_date(value: str) -> str | None:
    v = clean(value)
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", v)
    return v if m else None


def split_estado(cell: str) -> dict[str, Any]:
    """The register mixes commercial and tax state in one cell: 'enviada · vigente (2026-11-28)'."""
    raw = clean(cell)
    parts = [p.strip() for p in raw.split("·") if p.strip()]
    comercial, tributario, visto_en = None, None, None
    for part in parts:
        base = re.sub(r"\s*\(.*\)$", "", part).strip().lower()
        m = re.search(r"\((\d{4}-\d{2}-\d{2})\)", part)
        if m:
            visto_en = m.group(1)
        if base in {"vigente", "anulada", "no-encontrada", "indeterminado"}:
            tributario = base
        elif base:
            comercial = base
    return {"raw": raw, "comercial": comercial, "tributario": tributario, "tributarioVerificadoEl": visto_en}


FOLIO_IN_TEXT = re.compile(r"N[°º]?\s*0*(\d{1,4})")


def folio_key(value: str) -> str:
    digits = re.sub(r"\D", "", value)
    return str(int(digits)) if digits else ""


def load_boletas() -> list[dict[str, Any]]:
    text = (REG / "boletas.md").read_text(encoding="utf-8")
    out = []
    for row in table_after(text, "## Emitidas"):
        folio = clean(row.get("Folio", ""))
        archivo = clean(row.get("Archivo", ""))
        out.append(
            {
                "folio": folio,
                "fecha": iso_date(row.get("Fecha boleta", "")),
                "cliente": clean(row.get("Cliente", "")),
                "servicio": clean(row.get("Servicio", "")),
                "bruto": money(row.get("Bruto", "")),
                "retencion": money(row.get("Ret. 15,25%", "")),
                "liquido": money(row.get("Líquido", "")),
                "estado": split_estado(row.get("Estado", "")),
                "archivo": None if archivo.startswith("no archivada") else archivo,
                "notaArchivo": archivo if archivo.startswith("no archivada") else None,
            }
        )
    return out


def load_cobros() -> list[dict[str, Any]]:
    text = (REG / "cobros-programados.md").read_text(encoding="utf-8")
    out = []
    for row in table_after(text, None):
        out.append(
            {
                "cliente": clean(row.get("Cliente", "")),
                "servicio": clean(row.get("Servicio", "")),
                "periodicidad": clean(row.get("Periodicidad", "")),
                "ventana": clean(row.get("Ventana de emisión", "")),
                "ultimaEmision": clean(row.get("Última emisión", "")),
                "proximaVentana": clean(row.get("Próxima ventana", "")),
                "estado": clean(row.get("Estado", "")),
            }
        )
    return out


def load_correos() -> list[dict[str, Any]]:
    text = (REG / "correos.md").read_text(encoding="utf-8")
    out = []
    for row in table_after(text, "| Fecha | Estado | Asunto |"):
        out.append(
            {
                "fecha": clean(row.get("Fecha", "")),
                "estado": clean(row.get("Estado", "")).lower(),
                "asunto": clean(row.get("Asunto", "")),
                "messageId": clean(row.get("Message ID", "")) or None,
                "archivo": clean(row.get("Archivo local", "")),
            }
        )
    return out


def load_cliente() -> dict[str, Any]:
    base = CLIENTS / CLIENT_SLUG
    ident = {r["Campo"]: clean(r["Valor"]) for r in table_after((base / "cliente.md").read_text(encoding="utf-8"), "## Identificación")}
    contactos = table_after((base / "cliente.md").read_text(encoding="utf-8"), "## Contactos")
    return {
        "nombre": ident.get("Razón social"),
        "rut": ident.get("RUT"),
        "domicilio": optional(ident.get("Domicilio")),
        "comuna": optional(ident.get("Comuna")),
        "rubro": optional(ident.get("Rubro")),
        "rubroNota": (clean(ident.get("Rubro")) if optional(ident.get("Rubro")) is None else None),
        "marcas": ident.get("Marcas / activos digitales"),
        "contactos": [
            {
                "nombre": optional(c.get("Nombre")),
                "rol": c.get("Rol"),
                "email": optional(c.get("Email")),
                "telefono": optional(c.get("Teléfono")),
                "notas": c.get("Notas"),
            }
            for c in contactos
        ],
    }


def load_servicios() -> list[dict[str, Any]]:
    base = CLIENTS / CLIENT_SLUG / "servicios.md"
    if not base.exists():
        return []
    return [
        {
            "servicio": clean(r.get("Servicio", "")),
            "alcance": clean(r.get("Alcance", "")),
            "precio": clean(r.get("Precio", "")),
            "periodicidad": clean(r.get("Periodicidad", "")),
            "estado": clean(r.get("Estado", "")),
            "ultimaBoleta": clean(r.get("Última boleta", "")),
        }
        for r in table_after(base.read_text(encoding="utf-8"), "## Activos")
    ]


def link_correos(boletas: list[dict[str, Any]], correos: list[dict[str, Any]]) -> None:
    """Attach the last outgoing mail that names the folio, and the SII receipt."""
    for b in boletas:
        key = folio_key(b["folio"])
        enviados = [
            c for c in correos
            if "enviado" in c["estado"] and key and folio_key(c["asunto"] or "") == key
        ]
        recibidos = [
            c for c in correos
            if "recibido" in c["estado"] and key and folio_key(c["asunto"] or "") == key
        ]
        b["correoEnviado"] = enviados[-1] if enviados else None
        b["correoRecibidoSii"] = recibidos[-1] if recibidos else None


def build() -> dict[str, Any]:
    boletas = load_boletas()
    correos = load_correos()
    link_correos(boletas, correos)
    return {
        "generadoEl": datetime.now().astimezone().isoformat(timespec="seconds"),
        "fuente": {
            "registro": str(REG.relative_to(ROOT.parent)).replace("\\", "/"),
            "cliente": str((CLIENTS / CLIENT_SLUG).relative_to(ROOT.parent)).replace("\\", "/"),
        },
        "cliente": load_cliente(),
        "boletas": boletas,
        "cobros": load_cobros(),
        "correos": correos,
        "servicios": load_servicios(),
    }


def invariants(data: dict[str, Any]) -> list[str]:
    problems: list[str] = []
    for c in data["correos"]:
        if "enviado" in c["estado"] and not c["messageId"]:
            problems.append(f"correo sin Message ID marcado como enviado: {c['asunto'][:48]}")
    for b in data["boletas"]:
        if b["estado"]["tributario"] and "·" in b["estado"]["raw"]:
            if b["estado"]["raw"].count("·") > 1:
                problems.append(f"boleta {b['folio']}: la celda Estado acumula más de dos ejes")
        path = b["archivo"]
        if path:
            disk = ROOT.parent / path.replace("../", "")
            if not disk.exists():
                problems.append(f"boleta {b['folio']}: archivo declarado inexistente ({path})")
    return problems


def stable(data: dict[str, Any]) -> str:
    """Hash of everything except the timestamp, so drift is real drift."""
    copy = dict(data)
    copy.pop("generadoEl", None)
    return hashlib.sha256(json.dumps(copy, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="no escribe: falla si hay deriva o invariantes rotas")
    args = ap.parse_args()

    if not REG.exists():
        print(f"ERROR: no encuentro el registro en {REG}", file=sys.stderr)
        return 2

    data = build()
    problems = invariants(data)

    if args.check:
        if not OUT.exists():
            print(f"ERROR: falta {OUT}; corré sin --check para generarlo", file=sys.stderr)
            return 2
        on_disk = json.loads(OUT.read_text(encoding="utf-8"))
        if stable(on_disk) != stable(data):
            print("DERRIVA: app/data.json no coincide con los .md del registro", file=sys.stderr)
            for key in ("boletas", "cobros", "correos", "servicios", "cliente"):
                if json.dumps(on_disk.get(key), sort_keys=True) != json.dumps(data.get(key), sort_keys=True):
                    print(f"  sección distinta: {key}", file=sys.stderr)
            return 1
        if problems:
            print("INVARIANTES ROTAS:", file=sys.stderr)
            for p in problems:
                print("  " + p, file=sys.stderr)
            return 1
        print(f"ok · data.json en sincronía ({len(data['boletas'])} boletas, {len(data['cobros'])} cobros, {len(data['correos'])} correos)")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"escrito {OUT.relative_to(ROOT)} · {len(data['boletas'])} boletas · {len(data['cobros'])} cobros · {len(data['correos'])} correos")
    if problems:
        print("advertencias:", file=sys.stderr)
        for p in problems:
            print("  " + p, file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
