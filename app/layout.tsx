import '@fontsource/dm-sans/latin-400.css'
import '@fontsource/dm-sans/latin-500.css'
import '@fontsource/dm-sans/latin-700.css'
import '@fontsource/fraunces/latin-500.css'
import './style.css'
import './connected.css'
import { CanonicalHostGuard } from './components/canonical-host-guard'
import { getSiteUrl } from '../lib/config'
export const metadata = {
  title: 'SAMATVA · Neighbourhood market',
  description: 'Plan a meal, compare nearby shops and share a delivery.',
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <CanonicalHostGuard canonicalOrigin={getSiteUrl()} />
        {children}
      </body>
    </html>
  )
}
