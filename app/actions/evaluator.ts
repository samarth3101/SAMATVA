'use server'

import { redirect } from 'next/navigation'
import { evaluatorPreviewEnabled } from '../../lib/evaluator-preview'
import { createServerSupabase } from '../../lib/supabase/server'
import { signInAction, type AuthActionState } from './auth'

export async function openEvaluatorPreview(): Promise<AuthActionState> {
  if (!evaluatorPreviewEnabled()) return { error: 'The evaluator workspace is offline.' }
  const supabase = await createServerSupabase()
  if (!supabase) return { error: 'The evaluator workspace is offline.' }
  const { data } = await supabase.auth.getClaims()
  if (data?.claims?.sub) redirect('/home')

  // No caller-selected credentials, privileges or redirect. Use the normal sign-in path.
  const fields = new FormData()
  fields.set('email', 'buyer2@samatva.local')
  fields.set('password', process.env.SAMATVA_SEED_PASSWORD!)
  fields.set('next', '/home')
  const result = await signInAction({}, fields)
  return result.error ? { error: 'Could not open the demo. Please try again later.' } : result
}
