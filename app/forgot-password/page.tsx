import { ForgotPasswordForm } from '../components/auth-forms'
import { AuthScreen } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function ForgotPasswordPage() {
  return (
    <AuthScreen>
      <ForgotPasswordForm />
    </AuthScreen>
  )
}
