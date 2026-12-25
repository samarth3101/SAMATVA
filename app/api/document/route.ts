import { extract } from '../../../lib/document'
export const runtime = 'nodejs'
export const maxDuration = 60
const fail = (error: string, status: number) => Response.json({ error }, { status })
let start = Date.now(),
  used = 0
export async function POST(req: Request) {
  const key = process.env.SARVAM_API_KEY?.trim()
  const origin = req.headers.get('origin')
  if (
    !origin ||
    !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ||
    new URL(origin).host !== req.headers.get('host')
  )
    return fail('Local preview only', 403)
  if (!key) return fail('Use the sample or enter the details manually.', 503)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 4300000) return fail('Choose a photo under 4 MB.', 413)
  if (Date.now() - start > 60000) {
    start = Date.now()
    used = 0
  }
  if (++used > 6) return fail('Wait a minute before scanning again.', 429)
  try {
    const data = await req.formData()
    const file = data.get('page'),
      lang = data.get('language')
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 4000000 ||
      !['image/png', 'image/jpeg'].includes(file.type) ||
      typeof lang !== 'string' ||
      !['mr-IN', 'hi-IN', 'en-IN', 'indic'].includes(lang)
    )
      return fail('Choose a PNG or JPEG and a supported language.', 400)
    const sig = Buffer.from(await file.slice(0, 8).arrayBuffer()).toString('hex')
    if (file.type === 'image/png' ? sig !== '89504e470d0a1a0a' : !sig.startsWith('ffd8ff'))
      return fail('Unsupported file.', 400)
    return Response.json(await extract(key, file, lang))
  } catch (e) {
    const status =
      e instanceof Error && /^Sarvam \d+$/.test(e.message) ? ' (' + e.message + ')' : ''
    return fail(
      'Could not read the whole page' + status + '. Check the photo or enter the details manually.',
      502,
    )
  }
}
