'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { openEvaluatorPreview } from '../actions/evaluator'
import { Eye, EyeOff, ArrowRight, Play } from 'lucide-react'
import {
  forgotPasswordAction,
  resetPasswordAction,
  signInAction,
  signUpAction,
  type AuthActionState,
} from '../actions/auth'

const initial: AuthActionState = {}

function PasswordField({
  id,
  name,
  label,
  autoComplete,
  enterKeyHint = 'done',
}: {
  id: string
  name: string
  label: string
  autoComplete: 'current-password' | 'new-password'
  enterKeyHint?: 'next' | 'done'
}) {
  const [show, setShow] = useState(false)
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-pw-row">
        <input
          id={id}
          name={name}
          type={show ? 'text' : 'password'}
          aria-describedby={autoComplete === 'new-password' ? `${id}-hint` : undefined}
          autoComplete={autoComplete}
          required
          minLength={autoComplete === 'new-password' ? 8 : 1}
          enterKeyHint={enterKeyHint}
        />
        <button
          type="button"
          className="auth-pw-toggle"
          aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show}
          onClick={() => setShow((v) => !v)}
        >
          {show ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
        </button>
      </div>
      {autoComplete === 'new-password' && (
        <small id={`${id}-hint`}>8+ characters with a letter and a number.</small>
      )}
    </div>
  )
}

// Use the visitor's browser so Supabase can apply its per-IP guest limits.
async function openGuestSession(): Promise<AuthActionState> {
  try {
    const { createClient } = await import('../../lib/supabase/client')
    const { auth } = createClient()
    const { data } = await auth.getSession()
    if (!data.session) {
      const { error } = await auth.signInAnonymously({ options: { data: { display_name: 'Evaluator' } } })
      if (error) {
        return { error: error.status === 429
          ? 'Too many demo visits. Please try again later.'
          : 'Could not open the demo. Please try again.' }
      }
    }
    window.location.replace('/home')
    return {}
  } catch {
    return { error: 'Could not connect. Please check your connection and try again.' }
  }
}

export function SignInForm({ next, banner, evaluatorEnabled, guestEnabled }: {
  next?: string
  banner?: string
  evaluatorEnabled: boolean
  guestEnabled: boolean
}) {
  const [preview, startPreview, entering] = useActionState(guestEnabled ? openGuestSession : openEvaluatorPreview, initial)
  const [state, action, pending] = useActionState(signInAction, initial)
  return (
    <section className="sam-fade-in sam-login-card">
      <div>
        <h1>Welcome back</h1>
        <p>Sign in to pick up where you left off.</p>
      </div>
      {banner && <p className="auth-ok">{banner}</p>}
      {state.error && (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      )}
      <form className="auth-form" action={action}>
        {next && <input type="hidden" name="next" value={next} />}
        <label className="auth-field" htmlFor="signin-email">
          Email address
          <input
            id="signin-email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            required
            enterKeyHint="next"
          />
        </label>
        <PasswordField
          id="signin-password"
          name="password"
          label="Password"
          autoComplete="current-password"
        />
        <button className="sam-pill-dark" type="submit" disabled={pending || entering} style={{ width: '100%' }}>
          {pending ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
      <div className="auth-links">
        <Link href="/forgot-password" className="conn-link">
          Forgot password?
        </Link>
        <Link href="/register" className="conn-link">
          Create account
        </Link>
      </div>
      {(evaluatorEnabled || guestEnabled) && (
        <div className="sam-evaluator">
          <form action={startPreview}>
            <button className="sam-evaluator-button" disabled={entering || pending}>
              <Play size={16} aria-hidden="true" />
              {entering ? 'Opening demo…' : 'Continue as evaluator'}
            </button>
          </form>
          {guestEnabled && <small>Sample data · Try asking Sam for dinner for 15 under ₹2,000.</small>}
          {preview.error && <p className="auth-error" role="alert">{preview.error}</p>}
        </div>
      )}
    </section>
  )
}

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, initial)
  return (
    <section className="sam-fade-in sam-login-card">
      <div>
        <h1>Create account</h1>
        <p>Start as a buyer. Add a business after you verify your email.</p>
      </div>
      {state.error && (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      )}
      {state.message && (
        <p className="auth-ok" role="status" aria-live="polite">
          {state.message}
        </p>
      )}
      <form className="auth-form" action={action}>
        <label className="auth-field" htmlFor="signup-name">
          Full name
          <input
            id="signup-name"
            name="displayName"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            maxLength={120}
            enterKeyHint="next"
          />
        </label>
        <label className="auth-field" htmlFor="signup-email">
          Email address
          <input
            id="signup-email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            required
            enterKeyHint="next"
          />
        </label>
        <PasswordField
          id="signup-password"
          name="password"
          label="Password"
          autoComplete="new-password"
        />
        <button className="sam-pill-dark" type="submit" disabled={pending} style={{ width: '100%' }}>
          {pending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <div className="auth-links">
        <Link href="/login" className="conn-link">
          Already registered? Sign in
        </Link>
      </div>
    </section>
  )
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, initial)
  return (
    <section className="sam-fade-in sam-login-card">
      <div>
        <h1>Forgot password?</h1>
        <p>Enter your email to get a password reset link.</p>
      </div>
      {state.error && (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      )}
      {state.message && (
        <p className="auth-ok" role="status" aria-live="polite">
          {state.message}
        </p>
      )}
      <form className="auth-form" action={action}>
        <label className="auth-field" htmlFor="recover-email">
          Email address
          <input
            id="recover-email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            required
            enterKeyHint="done"
          />
        </label>
        <button className="sam-pill-dark" type="submit" disabled={pending} style={{ width: '100%' }}>
          {pending ? 'Sending link…' : 'Send recovery link'}
        </button>
      </form>
      <div className="auth-links">
        <Link href="/login" className="conn-link">
          Back to sign in
        </Link>
      </div>
    </section>
  )
}

export function ResetPasswordForm() {
  const [state, action, pending] = useActionState(resetPasswordAction, initial)
  return (
    <section className="sam-fade-in sam-login-card">
      <div>
        <h1>New password</h1>
        <p>Choose a new password for your account.</p>
      </div>
      {state.error && (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      )}
      {state.message && (
        <p className="auth-ok" role="status" aria-live="polite">
          {state.message}{' '}
          <Link href="/home" className="conn-link">
            Open Home →
          </Link>
        </p>
      )}
      <form className="auth-form" action={action}>
        <PasswordField
          id="reset-password"
          name="password"
          label="New password"
          autoComplete="new-password"
        />
        <button className="sam-pill-dark" type="submit" disabled={pending} style={{ width: '100%' }}>
          {pending ? 'Updating…' : 'Update password'}
        </button>
      </form>
      <div className="auth-links">
        <Link href="/login" className="conn-link">
          Back to sign in
        </Link>
      </div>
    </section>
  )
}
