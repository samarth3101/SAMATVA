// Package only the LSTM engine and compact dictionaries. These are served
// from this origin so reading a private photo needs no third-party scripts.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const assets = new Map([
  ['worker.min.js', 'tesseract.js/dist/worker.min.js'],
  ['core.wasm.js', 'tesseract.js-core/tesseract-core-lstm.wasm.js'],
  ...['eng', 'hin', 'mar'].map((lang) => {
    const file = lang + '.traineddata.gz'
    return [file, '@tesseract.js-data/' + lang + '/4.0.0_best_int/' + file] as const
  }),
])
export const dynamic = 'force-static'
export const dynamicParams = false
export function generateStaticParams() {
  return [...assets.keys()].map((asset) => ({ asset }))
}

export async function GET(_: Request, { params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params
  const file = assets.get(asset)
  if (!file) return new Response(null, { status: 404 })
  const data = await readFile(path.join(process.cwd(), 'node_modules', file))
  return new Response(new Uint8Array(data), {
    headers: {
      'Content-Type': asset.endsWith('.js') ? 'application/javascript' : 'application/octet-stream',
      'Cache-Control': 'public, max-age=86400',
    },
  })
}
