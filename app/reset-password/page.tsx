import { ResetPasswordForm } from '../components/auth-forms'
import { AuthScreen } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function ResetPasswordPage() {
  return (
    <AuthScreen>
      <ResetPasswordForm />
    </AuthScreen>
  )
}
