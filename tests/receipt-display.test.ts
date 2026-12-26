import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareReceipt, receiptCatalogue } from '../lib/receipt-display.ts'

const row = (sku: number, qty: number) => ({sku, qty: String(qty)})
const { bySku, label } = receiptCatalogue([
  {sku: 0, name_en: 'Paneer', unit_label:'200 g', product_id:'p'},
  {sku: 7, name_en: 'Oil', unit_label:'1 L', product_id:'o'},
  {sku: 8, name_en: 'Tea', unit_label:'125 g', product_id:'t'},
  {sku: 9, name_en: 'Tea', unit_label:'250 g', product_id:'t'},
  {sku: 10, name_en: 'Notebook', unit_label:'1 unit', product_id:'n'},
  {sku: 11, name_en: 'Binding', unit_label:'1 job', item_kind:'service'},
  {sku: 105, name_en: 'Tea', unit_label:'125 ml', product_id:'t'},
])
test('connected receipt labels cover catalogue SKUs, missing variants and services', () => {
  assert.equal(label(0),'Paneer · 200 g')
  assert.equal(label(10),'Notebook · 1 unit')
  assert.match(label(512), /unavailable/)
  assert.equal(bySku.has(11),false)
  assert.equal(compareReceipt([row(10,1)],[row(11,1)],bySku),null)
})
test('extra tea is never a substitution for fully matched oil', () => {
  assert.deepEqual(compareReceipt([row(7,12)], [row(8,1),row(7,12)], bySku), {missing:[],extra:[row(8,1)],comparable:false})
  assert.equal(compareReceipt([row(7,12)],[row(8,1)],bySku)?.comparable,false)
})
test('reordered and repeated rows match before comparing verified tea variants', () => {
  const order = [row(7,12),row(9,6)]
  assert.deepEqual(compareReceipt(order,[row(8,6),row(7,12),row(8,6)],bySku),{missing:[row(9,6)],extra:[row(8,12)],comparable:true})
  assert.equal(compareReceipt(order,[row(8,12)],bySku)?.comparable,false)
  assert.equal(compareReceipt([row(9,6)],[row(105,12)],bySku)?.comparable,false)
  assert.equal(compareReceipt(order,[row(999,12)],bySku),null)
})
