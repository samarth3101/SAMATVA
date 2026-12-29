// Offline reference database. Never connects to the running application's database.
import { DatabaseSync } from 'node:sqlite'
import { openSync, closeSync } from 'node:fs'
import { version } from '../lib/world/model.ts'
import { seedWorld } from '../lib/world/seed.ts'
const dest = process.argv[2]
if (!dest) throw Error('Choose a new output path: npm run world:export -- /tmp/pune.sqlite')
closeSync(openSync(dest, 'wx', 0o600))
const db = new DatabaseSync(dest)
try {
  seedWorld(db)
  console.log(version, db.prepare('SELECT count(*) AS offers FROM catalogue').get(), dest)
} finally {
  db.close()
}
