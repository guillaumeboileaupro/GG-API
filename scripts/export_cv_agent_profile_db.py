#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any


def table_exists(connection: sqlite3.Connection, name: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
        (name,),
    ).fetchone()
    return row is not None


def rows(connection: sqlite3.Connection, table: str) -> list[dict[str, Any]]:
    if not table_exists(connection, table):
        return []
    return [dict(row) for row in connection.execute(f'SELECT * FROM "{table}" ORDER BY id').fetchall()]


def export_database(database: Path) -> dict[str, Any]:
    if not database.is_file():
        raise FileNotFoundError(f"Base introuvable : {database}")
    connection = sqlite3.connect(database)
    connection.row_factory = sqlite3.Row
    try:
        facts = rows(connection, "facts")
        if table_exists(connection, "fact_tags"):
            for fact in facts:
                fact["tags"] = [
                    item["tag"]
                    for item in connection.execute(
                        "SELECT tag FROM fact_tags WHERE fact_id=? ORDER BY tag",
                        (fact["id"],),
                    ).fetchall()
                ]
        return {
            "format": "gg-cv-agent-profile-db-v1",
            "source": str(database.resolve()),
            "facts": facts,
            "chatMessages": rows(connection, "chat_messages"),
            "offers": rows(connection, "offers"),
            "questions": rows(connection, "questions"),
            "matches": rows(connection, "matches"),
        }
    finally:
        connection.close()


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Exporte la mémoire SQLite de l’ancien agent CV vers un JSON importable dans GG-Project."
    )
    parser.add_argument(
        "database",
        nargs="?",
        default="data/profile.db",
        help="Chemin de data/profile.db",
    )
    parser.add_argument(
        "--output",
        "-o",
        default="cv-agent-profile-db-export.json",
        help="Fichier JSON de sortie",
    )
    args = parser.parse_args()

    payload = export_database(Path(args.database).expanduser())
    output = Path(args.output).expanduser()
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Export écrit : {output.resolve()}")
    print(
        "Contenu : "
        f"{len(payload['facts'])} faits, "
        f"{len(payload['chatMessages'])} messages, "
        f"{len(payload['offers'])} offres, "
        f"{len(payload['questions'])} questions, "
        f"{len(payload['matches'])} matchings."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
