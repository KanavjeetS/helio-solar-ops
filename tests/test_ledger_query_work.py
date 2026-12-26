"""Count SQLite VM instructions, including skipped index entries, not just returned rows."""
import json
import sqlite3
import subprocess
import unittest


class ActivityCursorWork(unittest.TestCase):
    def test_deep_ties_do_not_walk_the_prior_pages(self):
        # Load the exact prepared queries used by the server, not SQL copies.
        sql = json.loads(subprocess.check_output([
            "node", "--input-type=module", "-e",
            'import {activityQueries} from "./src/sqlite-audit.mjs"; console.log(JSON.stringify(activityQueries));',
        ], text=True))
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
          CREATE TABLE events(site TEXT,seq INTEGER,token TEXT,payload TEXT,hash TEXT,PRIMARY KEY(site,seq));
          CREATE INDEX events_clock_seq ON events(site,json_extract(payload,'$.at') DESC,seq DESC);
        """)
        db.executemany("INSERT INTO events VALUES ('A',?,'t',?,'h')", (
            (seq, '{"at":"same"}') for seq in range(1,20002)
        ))
        def measured(statement, args):
            steps = 0
            def tick():
                nonlocal steps
                steps += 1
                return 0
            db.set_progress_handler(tick,1)
            try:
                rows = db.execute(statement,args).fetchall()
            finally:
                db.set_progress_handler(None,0)
            return [r[1] for r in rows],steps
        first,first_steps = measured(sql["first"], ("A",2))
        shallow,shallow_steps = measured(sql["ties"],("A","same",20000,2))
        deep,deep_steps = measured(sql["ties"],("A","same",3,2))
        before,before_steps = measured(sql["before"],("A","same",2))
        self.assertEqual([first,shallow,deep,before], [[20001,20000],[19999,19998],[2,1],[]])
        # The previous composite row-value inequality needed ~220,000
        # instructions on this input despite returning only the same two rows.
        self.assertLess(max(first_steps,shallow_steps,deep_steps,before_steps),200)
