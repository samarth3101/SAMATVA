// Strictly capped single-attempt live trial harness (requires explicit authorization + budget).
// Tracks stage counts separately across speak, transcribe and interpret.
import { interpret, speak, transcribe } from '../lib/sarvam.ts'
if (process.env.SAMATVA_DISABLE_SARVAM === '1') {
  throw Error('Refusing to run live trial while SAMATVA_DISABLE_SARVAM=1.')
}
const key = process.env.SARVAM_API_KEY?.trim()
if (!key) throw Error('Set SARVAM_API_KEY locally first.')

const counts = { speak: 0, transcribe: 0, interpret: 0 }
counts.speak += 1
const audio = await speak(key, 'मला पनीर आणि दोन टोमॅटो हवे आहेत.', 'mr-IN')
const data = Buffer.from(audio, 'base64')
if (data.length < 1000) throw Error('Unexpected audio')
console.log('Bulbul returned a synthetic Marathi clip. Calls:', counts)

counts.transcribe += 1
const text = await transcribe(key, new File([data], 'request.wav', { type: 'audio/wav' }))
console.log('Saaras transcript of the synthetic clip:', text)

const result = await interpret(key, text, null, 'mr-IN', {
  maxAttempts: 1,
  onAttempt: () => {
    counts.interpret += 1
  },
})
console.log('Sarvam 105B suggested:', result)
console.log('Per-stage provider call accounting:', counts)
if (!result.items.some((x) => x.sku === 0))
  throw Error('Paneer missing. Review the transcript and draft.')
