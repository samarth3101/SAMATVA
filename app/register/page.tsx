import { SignUpForm } from '../components/auth-forms'
import { AuthScreen } from '../components/design-primitives'

export const dynamic = 'force-dynamic'

export default function RegisterPage() {
  return (
    <AuthScreen>
      <SignUpForm />
    </AuthScreen>
  )
}
