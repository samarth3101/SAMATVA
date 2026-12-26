// Phase 7B Recheck — Shared client-side audio normalization to measurable 16 kHz mono PCM WAV.
// Ensures real Chromium MediaRecorder (WebM/Opus), Safari (MP4/AAC), and Firefox (Ogg/Opus)
// recordings produce a server-measurable RIFF/WAVE clip strictly <= 12.0 s and <= 2 MiB.
import { MAX_AUDIO_BYTES, MAX_AUDIO_DURATION_SECONDS, validateAudioBuffer } from './audio-guard.ts'

export const TARGET_PCM_SAMPLE_RATE = 16_000
// Auto-stop slightly ahead of the hard 12.0 s server cap so MediaRecorder flush jitter never overshoots.
export const RECORDER_AUTO_STOP_MS = 11_750

export function encodeMonoPcm16Wav(
  samples: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = TARGET_PCM_SAMPLE_RATE,
): Uint8Array {
  const safeSourceRate = sourceSampleRate > 0 ? sourceSampleRate : targetSampleRate
  const targetLen =
    safeSourceRate === targetSampleRate
      ? samples.length
      : Math.max(1, Math.round((samples.length * targetSampleRate) / safeSourceRate))
  const pcmBytes = targetLen * 2
  const out = new Uint8Array(44 + pcmBytes)
  const dv = new DataView(out.buffer)

  const writeAscii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) out[offset + i] = s.charCodeAt(i)
  }

  writeAscii(0, 'RIFF')
  dv.setUint32(4, 36 + pcmBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  dv.setUint32(16, 16, true) // PCM chunk size
  dv.setUint16(20, 1, true) // PCM format
  dv.setUint16(22, 1, true) // mono
  dv.setUint32(24, targetSampleRate, true)
  dv.setUint32(28, targetSampleRate * 2, true) // byteRate = sampleRate * numChannels * bytesPerSample
  dv.setUint16(32, 2, true) // blockAlign
  dv.setUint16(34, 16, true) // bitsPerSample
  writeAscii(36, 'data')
  dv.setUint32(40, pcmBytes, true)

  const ratio = samples.length / targetLen
  for (let i = 0; i < targetLen; i += 1) {
    let val: number
    if (safeSourceRate === targetSampleRate) {
      val = samples[i] ?? 0
    } else {
      const pos = i * ratio
      const idx = Math.floor(pos)
      const frac = pos - idx
      const s0 = samples[idx] ?? 0
      const s1 = samples[Math.min(samples.length - 1, idx + 1)] ?? s0
      val = s0 + (s1 - s0) * frac
    }
    const clamped = Math.max(-1, Math.min(1, Number.isFinite(val) ? val : 0))
    dv.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true)
  }

  return out
}

export type NormalizedRecordingResult =
  | { ok: true; blob: Blob; durationSeconds: number }
  | { ok: false; code: string; message: string }

function mixToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length
  const channels = Math.max(1, buffer.numberOfChannels)
  const mono = new Float32Array(len)
  if (channels === 1) {
    mono.set(buffer.getChannelData(0))
    return mono
  }
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch)
    for (let i = 0; i < len; i += 1) {
      mono[i] += (data[i] ?? 0) / channels
    }
  }
  return mono
}

function isWavHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  return (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  )
}

export async function normalizeBlobToPcmWav(rawBlob: Blob): Promise<NormalizedRecordingResult> {
  if (!rawBlob || rawBlob.size === 0) {
    return { ok: false, code: 'EMPTY_AUDIO', message: 'No audio captured. Record again or type your request below.' }
  }
  if (rawBlob.size > MAX_AUDIO_BYTES * 2) {
    // Allow slightly larger compressed input pre-decode only up to 4 MiB; final WAV is strictly <= 2 MiB.
    return {
      ok: false,
      code: 'AUDIO_TOO_LARGE',
      message: `Recording exceeded the ${MAX_AUDIO_DURATION_SECONDS} s / 2 MiB pilot limit. Try a shorter clip or type below.`,
    }
  }

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer())
  if (isWavHeader(rawBytes)) {
    const check = validateAudioBuffer(rawBytes, 'audio/wav')
    if (!check.ok) {
      return { ok: false, code: check.code, message: check.message }
    }
    return { ok: true, blob: new Blob([rawBytes.slice()], { type: 'audio/wav' }), durationSeconds: check.durationSeconds }
  }

  const AudioCtx =
    typeof window !== 'undefined'
      ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
      : undefined
  if (!AudioCtx) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      message: 'This browser cannot prepare a measurable WAV recording. Please type your request below.',
    }
  }

  const ctx = new AudioCtx()
  try {
    const decoded = await ctx.decodeAudioData(rawBytes.slice().buffer)
    if (!decoded || decoded.length === 0 || !Number.isFinite(decoded.duration) || decoded.duration <= 0) {
      return {
        ok: false,
        code: 'EMPTY_AUDIO',
        message: 'No audio captured. Record again or type your request below.',
      }
    }
    if (decoded.duration > MAX_AUDIO_DURATION_SECONDS) {
      return {
        ok: false,
        code: 'DURATION_EXCEEDED',
        message: `Recording is ${decoded.duration.toFixed(2)} s, above the ${MAX_AUDIO_DURATION_SECONDS} s pilot limit.`,
      }
    }
    const mono = mixToMono(decoded)
    const wavBytes = encodeMonoPcm16Wav(mono, decoded.sampleRate, TARGET_PCM_SAMPLE_RATE)
    const check = validateAudioBuffer(wavBytes, 'audio/wav')
    if (!check.ok) {
      return { ok: false, code: check.code, message: check.message }
    }
    const wavCopy = new Uint8Array(wavBytes.byteLength)
    wavCopy.set(wavBytes)
    return {
      ok: true,
      blob: new Blob([wavCopy], { type: 'audio/wav' }),
      durationSeconds: check.durationSeconds,
    }
  } catch {
    return {
      ok: false,
      code: 'UNKNOWN_DURATION',
      message: 'Could not prepare a measurable WAV recording. Please record again or type your request below.',
    }
  } finally {
    await ctx.close().catch(() => {})
  }
}
