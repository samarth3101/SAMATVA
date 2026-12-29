import test from 'node:test'
import assert from 'node:assert/strict'
import { guestWindow, scanState } from '../lib/scan-session.ts'

const now = 1800000000000
const id = '620a3af0-33e9-47ba-8629-7092b9fdd6cc'
const token = `${now + guestWindow}.${id}`

test('scan sessions expire 15 minutes after opening even when revisited', () => {
  assert.equal(guestWindow, 900000)
  assert.deepEqual(scanState(undefined, now), { status: 'new' })
  assert.deepEqual(scanState(token, now), { status: 'active', id, remaining: guestWindow })
  assert.deepEqual(scanState(token, now + guestWindow - 1), { status: 'active', id, remaining: 1 })
  assert.equal(scanState(token, now + guestWindow).status, 'ended')
})

test('spent or invalid guest markers never count as a fresh visit', () => {
  for (const value of ['', 'used', 'bad', token + 'x', `${now + guestWindow + 1}.${id}`]) {
    assert.equal(scanState(value, now).status, 'ended')
  }
})
