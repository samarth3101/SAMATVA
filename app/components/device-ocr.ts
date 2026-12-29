export async function prepare(file: File) {
  if (file.size > 12 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error()
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width * bitmap.height > 50_000_000) throw Error()
    const ratio = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.86)
  } finally {
    bitmap.close()
  }
}

export async function readPrint(src: string, lang: string, signal: AbortSignal) {
  const { createWorker, OEM } = await import('tesseract.js')
  const base = location.origin + '/ocr'
  signal.throwIfAborted()
  const worker = await createWorker(lang === 'eng' ? lang : [lang, 'eng'], OEM.LSTM_ONLY, {
    workerPath: base + '/worker.min.js',
    workerBlobURL: false,
    corePath: base + '/core.wasm.js',
    langPath: base,
    gzip: true,
    errorHandler: () => {},
  })
  const stop = () => {
    void worker.terminate()
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', stop)
    const { data } = await worker.recognize(src)
    return data.text
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
