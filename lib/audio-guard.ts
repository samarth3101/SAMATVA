// Phase 7B — Strict audio upload validation (MIME/signature agreement, 2 MiB size, <= 12.0 s exact duration).
// Rejects unknown/unmeasurable durations and any MIME vs container mismatch before dispatch.

export const MAX_AUDIO_BYTES = 2 * 1024 * 1024 // 2 MiB
export const MAX_AUDIO_DURATION_SECONDS = 12

const SUPPORTED_AUDIO_MIME = /^audio\/(webm|mp4|m4a|ogg|wav|x-wav|wave|mpeg)(;.*)?$/i

export type AudioValidationResult =
  | {
      ok: true
      detectedFormat: 'wav' | 'ogg' | 'webm' | 'mp4' | 'mp3'
      sizeBytes: number
      durationSeconds: number
    }
  | {
      ok: false
      code:
        | 'EMPTY_AUDIO'
        | 'AUDIO_TOO_LARGE'
        | 'UNSUPPORTED_FORMAT'
        | 'INVALID_SIGNATURE'
        | 'FORMAT_MIME_MISMATCH'
        | 'UNKNOWN_DURATION'
        | 'DURATION_EXCEEDED'
      message: string
    }

function declaredFormatFromMime(mimeType: string): 'wav' | 'ogg' | 'webm' | 'mp4' | 'mp3' | null {
  const base = mimeType.split(';')[0].trim().toLowerCase()
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') return 'wav'
  if (base === 'audio/mp4' || base === 'audio/m4a') return 'mp4'
  if (base === 'audio/ogg') return 'ogg'
  if (base === 'audio/webm') return 'webm'
  if (base === 'audio/mpeg') return 'mp3'
  return null
}

function detectSignatureFormat(bytes: Uint8Array): 'wav' | 'ogg' | 'webm' | 'mp4' | 'mp3' | null {
  if (bytes.length < 12) return null
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.slice(start, start + len))

  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'wav'
  if (ascii(0, 4) === 'OggS') return 'ogg'
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'
  if (ascii(4, 4) === 'ftyp') return 'mp4'
  if (ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'mp3'
  return null
}

function parseWavDurationSeconds(bytes: Uint8Array): number | null {
  if (bytes.length < 44) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 12
  let byteRate = 0
  let dataBytes = 0
  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(...bytes.slice(offset, offset + 4))
    const chunkSize = dv.getUint32(offset + 4, true)
    if (chunkSize > bytes.length - (offset + 8)) {
      // Truncated chunk header/payload cannot be trusted for duration
      return null
    }
    if (chunkId === 'fmt ' && offset + 20 <= bytes.length) {
      byteRate = dv.getUint32(offset + 16, true)
    } else if (chunkId === 'data') {
      dataBytes = chunkSize
      break
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }
  if (byteRate <= 0 || dataBytes <= 0) return null
  return dataBytes / byteRate
}

function parseMp4DurationSeconds(bytes: Uint8Array): number | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const readBox = (start: number, end: number): number | null => {
    let off = start
    while (off + 8 <= end) {
      let size = dv.getUint32(off, false)
      const type = String.fromCharCode(...bytes.slice(off + 4, off + 8))
      let headerSize = 8
      if (size === 1) {
        if (off + 16 > end) return null
        const hi = dv.getUint32(off + 8, false)
        const lo = dv.getUint32(off + 12, false)
        size = hi * 2 ** 32 + lo
        headerSize = 16
      } else if (size === 0) {
        size = end - off
      }
      if (size < headerSize || off + size > end) return null
      if (type === 'moov') {
        const inner = readBox(off + headerSize, off + size)
        if (inner !== null) return inner
      } else if (type === 'mvhd') {
        const body = off + headerSize
        if (body + 4 > off + size) return null
        const version = dv.getUint8(body)
        if (version === 0) {
          if (body + 20 > off + size) return null
          const timescale = dv.getUint32(body + 12, false)
          const duration = dv.getUint32(body + 16, false)
          return timescale > 0 && duration > 0 ? duration / timescale : null
        }
        if (version === 1) {
          if (body + 32 > off + size) return null
          const timescale = dv.getUint32(body + 20, false)
          const hi = dv.getUint32(body + 24, false)
          const lo = dv.getUint32(body + 28, false)
          const duration = hi * 2 ** 32 + lo
          return timescale > 0 && duration > 0 ? duration / timescale : null
        }
        return null
      }
      off += size
    }
    return null
  }
  return readBox(0, bytes.length)
}

export function validateAudioBuffer(
  bytes: Uint8Array,
  mimeType: string,
  claimedDurationSeconds?: number | null,
): AudioValidationResult {
  if (!bytes || bytes.length === 0) {
    return { ok: false, code: 'EMPTY_AUDIO', message: 'Recording is empty. Record a short clip or type your request.' }
  }
  if (bytes.length > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      code: 'AUDIO_TOO_LARGE',
      message: 'Audio exceeds the 2 MiB pilot limit. Keep recordings under 12 seconds.',
    }
  }
  if (!SUPPORTED_AUDIO_MIME.test(mimeType.trim())) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      message: 'Unsupported audio format. Use WAV or M4A/MP4 up to 12 seconds.',
    }
  }
  const declared = declaredFormatFromMime(mimeType)
  const detected = detectSignatureFormat(bytes)
  if (!detected) {
    return {
      ok: false,
      code: 'INVALID_SIGNATURE',
      message: 'Audio file signature could not be verified. Record again or type your request.',
    }
  }
  if (!declared || declared !== detected) {
    return {
      ok: false,
      code: 'FORMAT_MIME_MISMATCH',
      message: `Declared MIME type (${mimeType}) does not match detected ${detected.toUpperCase()} audio content.`,
    }
  }

  let measured: number | null = null
  if (detected === 'wav') {
    measured = parseWavDurationSeconds(bytes)
  } else if (detected === 'mp4') {
    measured = parseMp4DurationSeconds(bytes)
  }
  // Fail closed when server cannot reliably measure exact clip duration!
  if (measured === null || !Number.isFinite(measured) || measured <= 0) {
    return {
      ok: false,
      code: 'UNKNOWN_DURATION',
      message: 'Could not verify exact audio duration on the server. Upload a valid WAV or M4A clip (≤ 12 s) or type your request.',
    }
  }

  const effective =
    typeof claimedDurationSeconds === 'number' && Number.isFinite(claimedDurationSeconds) && claimedDurationSeconds > 0
      ? Math.max(measured, claimedDurationSeconds)
      : measured

  if (effective > MAX_AUDIO_DURATION_SECONDS) {
    return {
      ok: false,
      code: 'DURATION_EXCEEDED',
      message: `Recording is ${effective.toFixed(2)} s, above the ${MAX_AUDIO_DURATION_SECONDS} s pilot limit.`,
    }
  }

  return {
    ok: true,
    detectedFormat: detected,
    sizeBytes: bytes.length,
    durationSeconds: measured,
  }
}
