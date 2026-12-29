// Offline reference database. Never connects to the running application's database.
import { DatabaseSync } from 'node:sqlite'
import { openSync, closeSync } from 'node:fs'
import {
  actors,
  markets,
  memberships,
  links,
  products,
  variants,
  offerAt,
  offerCount,
  services,
  historyCount,
  historyAt,
  version,
} from '../lib/world/model.ts'
import { day, stories } from '../lib/world/simulation.ts'

const dest = process.argv[2]
if (!dest) throw Error('Choose a new output path: npm run world:export -- /tmp/pune.sqlite')
closeSync(openSync(dest, 'wx', 0o600))
const db = new DatabaseSync(dest)
try {
  db.exec(`
PRAGMA foreign_keys=ON;
BEGIN;
CREATE TABLE edition(version TEXT PRIMARY KEY, synthetic INTEGER CHECK(synthetic=1));
CREATE TABLE market(id TEXT PRIMARY KEY,name TEXT,area TEXT,trading_rule TEXT);
CREATE TABLE actor(id TEXT PRIMARY KEY,name TEXT UNIQUE,segment TEXT,kind TEXT,market TEXT REFERENCES market,language TEXT,example TEXT);
CREATE INDEX directory ON actor(market,segment);
CREATE INDEX by_kind ON actor(kind);
CREATE TABLE membership(person TEXT REFERENCES actor,organisation TEXT REFERENCES actor,role TEXT,PRIMARY KEY(person,organisation));
CREATE TABLE relationship(buyer TEXT REFERENCES actor,provider TEXT REFERENCES actor,need TEXT,CHECK(buyer<>provider),PRIMARY KEY(buyer,provider));
CREATE INDEX incoming ON relationship(provider,buyer);
CREATE TABLE product(id INTEGER PRIMARY KEY,name TEXT,brand TEXT,aliases TEXT,unit TEXT,UNIQUE(name,brand));
CREATE INDEX lookup ON product(name COLLATE NOCASE);
CREATE TABLE variant(id TEXT PRIMARY KEY,product INTEGER REFERENCES product,units INTEGER CHECK(units>0),grade TEXT,UNIQUE(product,units,grade));
CREATE TABLE offer(id TEXT PRIMARY KEY,seller TEXT REFERENCES actor,variant TEXT REFERENCES variant,paise INTEGER CHECK(paise>0),opening INTEGER CHECK(opening>=0),UNIQUE(seller,variant));
CREATE INDEX compare_price ON offer(variant,paise);
CREATE TABLE service(id TEXT PRIMARY KEY,seller TEXT REFERENCES actor,name TEXT,basis TEXT);
CREATE INDEX service_by_seller ON service(seller);
CREATE TABLE trade(id TEXT PRIMARY KEY,buyer TEXT,seller TEXT,offer TEXT REFERENCES offer,description TEXT,quantity INTEGER,basis TEXT,paise INTEGER CHECK(paise>0),relative_day INTEGER,minute INTEGER,FOREIGN KEY(buyer,seller) REFERENCES relationship);
CREATE INDEX buy_history ON trade(buyer,relative_day DESC,minute DESC);
CREATE INDEX sale_history ON trade(seller,relative_day DESC,minute DESC);
CREATE TABLE movement(at_time TEXT PRIMARY KEY,reason TEXT,details TEXT,offer TEXT REFERENCES offer,delta INTEGER);
CREATE TABLE scenario(id INTEGER PRIMARY KEY,title TEXT,theme TEXT,offer TEXT REFERENCES offer,definition TEXT CHECK(json_valid(definition)));
CREATE VIEW catalogue AS SELECT o.id AS offer,a.name AS seller,m.area,p.name,p.brand,p.aliases,v.units,p.unit,v.grade,o.paise,o.opening FROM offer o JOIN variant v ON v.id=o.variant JOIN product p ON p.id=v.product JOIN actor a ON a.id=o.seller JOIN market m ON m.id=a.market;
`)
  function insert(table, count, fn) {
    const row = fn(0)
    const stmt = db.prepare('INSERT INTO ' + table + ' VALUES (' + row.map(() => '?').join(',') + ')')
    for (let i = 0; i < count; i++) stmt.run(...fn(i))
  }
  insert('edition', 1, () => [version, 1])
  insert('market', markets.length, (i) => {
    const m = markets[i]
    return [m.id, m.name, m.area, m.rule]
  })
  insert('actor', actors.length, (i) => {
    const a = actors[i]
    return [a.id, a.name, a.group, a.kind, a.market, a.language, a.offer]
  })
  insert('membership', memberships.length, (i) => {
    const m = memberships[i]
    return [m.person, m.organisation, m.role]
  })
  insert('relationship', links.length, (i) => {
    const e = links[i]
    return [e.buyer, e.provider, e.need]
  })
  insert('product', products.length, (i) => {
    const p = products[i]
    return [i, p.name, p.brand, p.aliases, p.unit]
  })
  insert('variant', variants.length, (i) => {
    const v = variants[i]
    return [v.id, v.product, v.units, v.grade]
  })
  insert('offer', offerCount, (i) => {
    const o = offerAt(i)
    return [o.id, o.seller, o.variant, o.paise, o.stock]
  })
  insert('service', services.length, (i) => {
    const s = services[i]
    return [s.id, s.seller, s.name, s.basis]
  })
  insert('trade', historyCount, (i) => {
    const t = historyAt(i)
    return [t.id, t.buyer, t.seller, t.offerId, t.description, t.quantity, t.basis, t.paise, t.day, t.minute]
  })
  insert('movement', day.length, (i) => {
    const [time, name, text, n, d] = day[i]
    return [time, name, text, offerAt(n).id, d]
  })
  insert('scenario', stories.length, (i) => {
    const s = stories[i]
    return [i + 1, s.title, s.theme, s.item ? offerAt(s.item.index).id : null, JSON.stringify(s)]
  })
  if (
    db.prepare('PRAGMA foreign_key_check').all().length ||
    db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok'
  )
    throw Error('Integrity check failed')
  db.exec('COMMIT; ANALYZE')
  console.log(version, db.prepare('SELECT count(*) AS offers FROM catalogue').get(), dest)
} finally {
  db.close()
}
