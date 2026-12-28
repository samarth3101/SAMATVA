// Run after replacing a bundled mono PCM16 welcome. A small playback envelope
// keeps the drop in sync on mobile without a second fetch or an AudioContext.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const hz = 30
function envelope(language) {
  const wav = readFileSync('public/voice/sam-' + language + '.wav')
  let rate
  for (let pos = 12; pos + 8 <= wav.length; ) {
    const tag = wav.toString('ascii', pos, pos + 4)
    const size = wav.readUInt32LE(pos + 4)
    pos += 8
    if (tag === 'fmt ') {
      assert.equal(wav.readUInt16LE(pos), 1)
      assert.equal(wav.readUInt16LE(pos + 2), 1)
      assert.equal(wav.readUInt16LE(pos + 14), 16)
      rate = wav.readUInt32LE(pos + 4)
    }
    if (tag === 'data') {
      assert.ok(rate && pos + size <= wav.length)
      const step = Math.round(rate / hz)
      const levels = []
      for (let i = 0; i < size / 2; i += step) {
        let energy = 0
        for (let j = i; j < Math.min(i + step, size / 2); j++)
          energy += (wav.readInt16LE(pos + 2 * j) / 32768) ** 2
        const db = 10 * Math.log10(energy / step)
        levels.push(Math.max(0, Math.min(100, Math.round((db + 50) * 2.8))))
      }
      return levels
    }
    pos += size + (size % 2)
  }
  throw Error('Missing audio data')
}
const levels = Object.fromEntries(['en-IN', 'hi-IN', 'mr-IN'].map((lang) => [lang, envelope(lang)]))
writeFileSync('app/components/greeting-levels.json', JSON.stringify({ hz, levels }) + '\n')
