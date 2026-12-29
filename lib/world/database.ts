import { DatabaseSync } from 'node:sqlite'
import { seedWorld } from './seed.ts'
import type { Need } from './intent.ts'
import { names } from './intent.ts'
import type { Candidates } from './market.ts'

// One immutable, indexed projection per warm process. No accounts or per-visitor writes.
function openCatalogue() {
  const db = new DatabaseSync(':memory:')
  try {
    seedWorld(db, false)
    db.exec('CREATE INDEX goods_by_name ON product(name); PRAGMA query_only=ON;')
    const goods =
      db.prepare(`SELECT o.id FROM product p JOIN variant v ON v.product=p.id JOIN offer o ON o.variant=v.id
 WHERE p.name=? AND (? IS NULL OR p.brand=?) LIMIT 60`)
    const jobs = db.prepare(`SELECT s.id FROM actor a JOIN service s ON s.seller=a.id
 WHERE a.kind=? OR (?='Stays' AND a.segment='Stays') LIMIT 128`)
    const indexes = (rows: Record<string, unknown>[]) =>
      rows.map((row) => Number(String(row.id).slice(1)) - 1).sort((a, b) => a - b)
    return (need: Need): Candidates =>
      names.has(need.item)
        ? { goods: indexes(goods.all(need.item, need.brand ?? null, need.brand ?? null)), jobs: [] }
        : { goods: [], jobs: indexes(jobs.all(need.item, need.item)) }
  } catch (e) {
    db.close()
    throw e
  }
}
let read: ReturnType<typeof openCatalogue> | undefined
export function queryWorld(need: Need) {
  read ??= openCatalogue()
  return read(need)
}
