"""Create a consistent, dated SQLite backup of the Microfinance Manager database."""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path


PROJECT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATABASE = PROJECT_DIR / "data" / "microfinance.db"
DEFAULT_BACKUP_DIR = PROJECT_DIR / "data" / "backups"


def create_backup(database_path: Path, backup_dir: Path, retention_days: int = 90) -> Path:
    database_path = database_path.expanduser().resolve()
    backup_dir = backup_dir.expanduser().resolve()
    if not database_path.is_file():
        raise FileNotFoundError(f"SQLite database not found: {database_path}")

    backup_dir.mkdir(parents=True, exist_ok=True)
    day = datetime.now().astimezone().strftime("%Y-%m-%d")
    backup_path = backup_dir / f"microfinance-{day}.db"
    temporary_path = backup_dir / f"microfinance-{day}.db.tmp"

    try:
        source = sqlite3.connect(str(database_path), timeout=30)
        destination = sqlite3.connect(str(temporary_path), timeout=30)
        try:
            source.backup(destination)
            result = destination.execute("PRAGMA integrity_check").fetchone()
            if not result or result[0] != "ok":
                raise sqlite3.DatabaseError(f"Backup integrity check failed: {result}")
        finally:
            destination.close()
            source.close()
        os.replace(temporary_path, backup_path)
        cutoff = datetime.now().astimezone().date() - timedelta(days=max(0, retention_days))
        for candidate in backup_dir.glob("microfinance-????-??-??.db"):
            try:
                backup_date = datetime.strptime(candidate.stem.removeprefix("microfinance-"), "%Y-%m-%d").date()
            except ValueError:
                continue
            if backup_date < cutoff and candidate != backup_path:
                candidate.unlink()
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise

    return backup_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--database",
        type=Path,
        default=Path(os.environ.get("DATABASE_PATH", DEFAULT_DATABASE)),
        help="SQLite database file to back up",
    )
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=DEFAULT_BACKUP_DIR,
        help="Folder for dated backups (defaults to data/backups in OneDrive)",
    )
    parser.add_argument(
        "--retention-days",
        type=int,
        default=90,
        help="Number of days to retain dated backups (default: 90)",
    )
    args = parser.parse_args()

    try:
        backup_path = create_backup(args.database, args.backup_dir, args.retention_days)
    except Exception as exc:
        print(f"Database backup failed: {exc}", file=sys.stderr)
        return 1

    print(f"Verified SQLite backup created: {backup_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
