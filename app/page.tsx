import { WelcomeLanding } from './components/welcome-landing'
import { getAuthContext } from '../lib/dal'

export const dynamic = 'force-dynamic'

export default async function Page() {
  let isSignedIn = false
  try {
    const auth = await getAuthContext()
    isSignedIn = auth.state === 'authenticated'
  } catch {
    isSignedIn = false
  }

  return <WelcomeLanding isSignedIn={isSignedIn} />
}
