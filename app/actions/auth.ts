'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createServerSupabase } from '../../lib/supabase/server'
import { getSiteUrl, safeInternalPath } from '../../lib/config'
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  signInSchema,
  signUpSchema,
} from '../../lib/validation'
import { checkRateLimit } from '../../lib/rate-limit'

export type AuthActionState = {
  error?: string
  message?: string
}

export async function signInAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signInSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
    next: typeof formData.get('next') === 'string' ? formData.get('next') : undefined,
  })
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check your email and password.' }
  }

  const emailKey = parsed.data.email.toLowerCase()
  const rl = checkRateLimit(`auth:signin:${emailKey}`, 12, 60)
  if (!rl.allowed) {
    return { error: 'Too many sign-in attempts. Wait a minute and try again.' }
  }

  const supabase = await createServerSupabase()
  if (!supabase) {
    return { error: 'Connected Supabase services are unavailable.' }
  }

  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  })
  if (error) {
    return { error: 'Invalid email or password, or email not yet verified.' }
  }

  const target = safeInternalPath(parsed.data.next, '/market')
  revalidatePath('/', 'layout')
  redirect(target)
}

export async function signUpAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signUpSchema.safeParse({
    displayName: formData.get('displayName'),
    email: formData.get('email'),
    password: formData.get('password'),
  })
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check your registration details.' }
  }

  const emailKey = parsed.data.email.toLowerCase()
  const rl = checkRateLimit(`auth:signup:${emailKey}`, 6, 300)
  if (!rl.allowed) {
    return { error: 'Too many signup attempts. Please wait a few minutes.' }
  }

  const supabase = await createServerSupabase()
  if (!supabase) {
    return { error: 'Connected Supabase services are unavailable.' }
  }

  const siteUrl = getSiteUrl()
  // Never pass privileged roles in user_metadata; DB trigger provisions a plain shopper profile only.
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      emailRedirectTo: `${siteUrl}/auth/callback?next=/market`,
    },
  })
  if (error) {
    return { error: error.message }
  }

  return {
    message:
      'Account created. Check the local Mailpit inbox (http://127.0.0.1:54324) to verify your email before signing in.',
  }
}

export async function forgotPasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get('email') })
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Enter a valid email address.' }
  }

  const rl = checkRateLimit(`auth:recover:${parsed.data.email.toLowerCase()}`, 5, 300)
  if (!rl.allowed) {
    return { error: 'Please wait a few minutes before requesting another reset link.' }
  }

  const supabase = await createServerSupabase()
  if (!supabase) {
    return { error: 'Connected Supabase services are unavailable.' }
  }

  const siteUrl = getSiteUrl()
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${siteUrl}/auth/callback?next=/reset-password`,
  })

  // Generic success avoids account enumeration
  return {
    message:
      'If an account exists for that email, a recovery link has been sent to the local Mailpit inbox.',
  }
}

export async function resetPasswordAction(
  _prev: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = resetPasswordSchema.safeParse({ password: formData.get('password') })
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Choose a stronger password.' }
  }

  const supabase = await createServerSupabase()
  if (!supabase) {
    return { error: 'Connected Supabase services are unavailable.' }
  }

  const { data: userData } = await supabase.auth.getUser()
  if (!userData.user) {
    return { error: 'Recovery session expired. Request a new password reset link.' }
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password })
  if (error) {
    return { error: error.message }
  }

  return { message: 'Password updated. You can continue to the market.' }
}

export async function signOutAction() {
  const supabase = await createServerSupabase()
  if (supabase) {
    await supabase.auth.signOut({ scope: 'local' })
  }
  revalidatePath('/', 'layout')
  redirect('/login?signed_out=1')
}

export async function signOutAllAction() {
  const supabase = await createServerSupabase()
  if (supabase) {
    await supabase.auth.signOut({ scope: 'global' })
  }
  revalidatePath('/', 'layout')
  redirect('/login?signed_out=all')
}
