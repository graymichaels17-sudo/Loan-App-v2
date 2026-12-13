import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from scripts.backup_database import create_backup


class BackupDatabaseTests(unittest.TestCase):
    def test_backup_is_valid_and_old_dated_copies_are_pruned(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            database = root / "live.db"
            backup_dir = root / "backups"
            connection = sqlite3.connect(database)
            try:
                connection.execute("CREATE TABLE sample (id INTEGER PRIMARY KEY, value TEXT)")
                connection.execute("INSERT INTO sample(value) VALUES ('saved')")
                connection.commit()
            finally:
                connection.close()

            old_day = (datetime.now().astimezone().date() - timedelta(days=120)).strftime("%Y-%m-%d")
            old_backup = backup_dir / f"microfinance-{old_day}.db"
            backup_dir.mkdir()
            old_backup.write_bytes(b"old backup")

            backup = create_backup(database, backup_dir, retention_days=90)
            self.assertTrue(backup.is_file())
            self.assertFalse(old_backup.exists())
            connection = sqlite3.connect(backup)
            try:
                self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
                self.assertEqual(connection.execute("SELECT value FROM sample").fetchone()[0], "saved")
            finally:
                connection.close()


if __name__ == "__main__":
    unittest.main()
