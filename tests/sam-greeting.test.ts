import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveRequestDraft, buildDraftReadbackText, requestDraftSchema } from '../lib/request-draft.ts'

function resolve(text: string, language: 'en-IN' | 'hi-IN' | 'mr-IN' = 'en-IN') {
  return resolveRequestDraft({
    text, language, source: 'typed', scope: { workspaceId: null, actingAs: 'personal' },
    catalog: [], services: [],
  })
}

test('standalone greetings have a single friendly reply without shopping actions', () => {
  for (const [text, language, response] of [
    ['hi', 'en-IN', 'Hi! What can I help you with today?'],
    ['HELLO, Sam!', 'en-IN', 'Hi! What can I help you with today?'],
    ['नमस्ते', 'hi-IN', 'नमस्ते! आज मैं आपकी क्या मदद कर सकती हूँ?'],
    ['नमस्कार', 'mr-IN', 'नमस्कार! आज मी तुम्हाला कशी मदत करू शकते?'],
  ] as const) {
    const draft = resolve(text, language)
    assert.equal(requestDraftSchema.parse(draft).intent, 'greeting')
    assert.deepEqual(draft.nextActions, [])
    assert.deepEqual(draft.questions, [])
    assert.equal(buildDraftReadbackText(draft, []), response)
  }
})

test('a greeting followed by a request still goes through normal resolution', () => {
  for (const text of ['hi, 30 notebooks', 'hello, I need oil', 'highlighter', 'नमस्ते चावल']) {
    assert.notEqual(resolve(text).intent, 'greeting')
  }
})
