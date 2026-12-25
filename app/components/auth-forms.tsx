'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { Eye, EyeOff, ArrowRight } from 'lucide-react'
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
    <label className="auth-field" htmlFor={id}>
      {label}
      <div className="auth-pw-row">
        <input
          id={id}
          name={name}
          type={show ? 'text' : 'password'}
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
          {show ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </label>
  )
}

export function SignInForm({ next, banner }: { next?: string; banner?: string }) {
  const [state, action, pending] = useActionState(signInAction, initial)
  return (
    <section className="auth-card">
      <div>
        <div className="eyebrow">CONNECTED MODE</div>
        <h1>Sign in</h1>
        <p>Access live neighbourhood stock, orders and supplier records backed by Postgres.</p>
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
        <button className="primary" type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} />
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
      <div className="auth-links">
        <Link href="/" className="conn-link">
          Open separate sample mode
        </Link>
      </div>
    </section>
  )
}

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, initial)
  return (
    <section className="auth-card">
      <div>
        <div className="eyebrow">CONNECTED MODE</div>
        <h1>Create account</h1>
        <p>
          New accounts start as buyer profiles. After verifying your email, you can also create a
          shop or supplier workspace.
        </p>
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
          label="Password (8+ chars, letter and number)"
          autoComplete="new-password"
        />
        <button className="primary" type="submit" disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <div className="auth-links">
        <Link href="/login" className="conn-link">
          Already registered? Sign in
        </Link>
        <Link href="/" className="conn-link">
          Sample mode
        </Link>
      </div>
    </section>
  )
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, initial)
  return (
    <section className="auth-card">
      <div>
        <div className="eyebrow">ACCOUNT RECOVERY</div>
        <h1>Reset password</h1>
        <p>We will send a recovery link to your local Mailpit inbox if the email is registered.</p>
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
        <button className="primary" type="submit" disabled={pending}>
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
    <section className="auth-card">
      <div>
        <div className="eyebrow">ACCOUNT RECOVERY</div>
        <h1>Choose new password</h1>
        <p>Enter a new password for your connected SAMATVA account.</p>
      </div>
      {state.error && (
        <p className="auth-error" role="alert">
          {state.error}
        </p>
      )}
      {state.message && (
        <p className="auth-ok" role="status" aria-live="polite">
          {state.message}{' '}
          <Link href="/market" className="conn-link">
            Open market →
          </Link>
        </p>
      )}
      <form className="auth-form" action={action}>
        <PasswordField
          id="reset-password"
          name="password"
          label="New password (8+ chars, letter and number)"
          autoComplete="new-password"
        />
        <button className="primary" type="submit" disabled={pending}>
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
