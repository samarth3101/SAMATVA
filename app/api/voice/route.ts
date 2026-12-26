import { handleVoicePost } from '../../../lib/voice-route-core'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(req: Request) {
  return handleVoicePost(req)
}
