import assert from 'node:assert/strict'
import test from 'node:test'
import { HttpError, readJsonBody } from '../lib/http.ts'

function request(text: string) {
  const bytes = new TextEncoder().encode(text)
  let index = 0
  const body = new ReadableStream({
    pull(stream) {
      if (index === bytes.length) stream.close()
      else stream.enqueue(bytes.subarray(index, ++index))
    },
  })
  return new Request('http://localhost/', { method: 'POST', body, duplex: 'half' } as RequestInit)
}

test('chunked JSON accepts a split multibyte character exactly at the byte limit', async () => {
  const text = '{"text":"₹१"}'
  assert.deepEqual(await readJsonBody(request(text), Buffer.byteLength(text)), { text: '₹१' })
})

test('chunked JSON enforces the byte bound before the request ends', async () => {
  let cancelled = false
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(101)) },
    cancel() { cancelled = true },
  })
  const req = new Request('http://localhost/', { method: 'POST', body, duplex: 'half' } as RequestInit)
  await assert.rejects(readJsonBody(req, 100), (e) => e instanceof HttpError && e.status === 413)
  assert.equal(cancelled, true)
  assert.equal(body.locked, false)
})

test('missing and malformed JSON produce a client error', async () => {
  for (const text of ['', '  ', '{']) {
    await assert.rejects(readJsonBody(request(text)), (e) => e instanceof HttpError && e.status === 400)
  }
})
