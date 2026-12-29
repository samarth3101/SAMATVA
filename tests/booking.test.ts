import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { bookingReducer, bookingRequest } from '../lib/booking.ts'
import { scopedRefresh } from '../lib/scoped-refresh.ts'

test('uncertain writes must retry the original operation, late results are ignored', () => {
  const op = randomUUID()
  const request = bookingRequest.parse({
    op,
    body: { action: 'hold', slots: [randomUUID()], units: 1, total: 23000 },
  })
  const sending = bookingReducer({ phase: 'ready' }, { type: 'send', request })
  const uncertain = bookingReducer(sending, { type: 'uncertain', op })
  assert.equal(uncertain.phase, 'uncertain')
  assert.equal(
    bookingReducer(uncertain, { type: 'send', request: { ...request, op: randomUUID() } }),
    uncertain,
  )
  assert.deepEqual(bookingReducer(uncertain, { type: 'send', request }), sending)
  const done = bookingReducer(sending, { type: 'result', op, message: 'Held' })
  assert.equal(done.phase, 'ready')
  assert.equal(bookingReducer(done, { type: 'uncertain', op }), done)
  for (const body of [
    { ...request.body, buyer: randomUUID() },
    { ...request.body, units: 0 },
    { ...request.body, total: 3.4 },
    { action: 'cancel', id: randomUUID() },
  ]) {
    assert.equal(bookingRequest.safeParse({ op, body }).success, false)
  }
})
test('concurrent refreshes collapse into a single trailing read', async () => {
  const applied: number[] = []
  let calls = 0
  let complete!: () => void
  const wait = new Promise<void>((resolve) => {
    complete = resolve
  })
  const scope = scopedRefresh(
    async () => {
      calls++
      await wait
      return calls
    },
    (n) => applied.push(n),
  )
  const first = scope.refresh()
  await Promise.resolve()
  for (let i = 0; i < 50; i++) assert.equal(scope.refresh(), first)
  complete()
  await first
  assert.deepEqual(applied, [1, 2])
  scope.dispose()
})
test('leaving a workspace cancels the read and ignores completions even if the network ignores abort', async () => {
  let signal: AbortSignal | undefined
  let writes = 0
  const scope = scopedRefresh(
    async (s) => {
      signal = s
      return 'previous'
    },
    () => {
      writes++
    },
  )
  const p = scope.refresh()
  await Promise.resolve()
  scope.dispose()
  await p
  await scope.refresh()
  assert.ok(signal?.aborted)
  assert.equal(writes, 0)
})
