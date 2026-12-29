import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'

test('World export is indexed, self-contained, consistent and refuses an overwrite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'samatva-export-'))
  try {
    const file = join(dir, 'world.sqlite')
    const generate = () =>
      spawnSync(process.execPath, ['scripts/world-export.mjs', file], { encoding: 'utf8' })
    const run = generate()
    assert.equal(run.status, 0, run.stderr)
    const retry = generate()
    assert.notEqual(retry.status, 0)
    assert.match(retry.stderr, /EEXIST/)
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
      for (const [table, count] of Object.entries({
        market: 35,
        actor: 1460,
        relationship: 5000,
        product: 3000,
        variant: 10000,
        catalogue: 30000,
        service: 500,
        trade: 25000,
        movement: 16,
        scenario: 100,
      })) {
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n, count, table)
      }
      assert.equal(db.prepare(`
        SELECT COUNT(*) AS n FROM trade t JOIN offer o ON o.id=t.offer
        WHERE o.seller<>t.seller OR t.paise<>o.paise*t.quantity
      `).get()?.n, 0)
      assert.equal(db.prepare("SELECT opening FROM catalogue WHERE offer='O1'").get()?.opening, 18)
      assert.equal(db.prepare("SELECT SUM(delta) AS n FROM movement WHERE offer='O1'").get()?.n, -5)
      assert.ok(db.prepare("PRAGMA index_list('offer')").all().some(row => row.name === 'compare_price'))
    } finally {
      db.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
