import '@fontsource/dm-sans/latin-400.css'
import '@fontsource/dm-sans/latin-500.css'
import '@fontsource/dm-sans/latin-700.css'
import '@fontsource/fraunces/latin-500.css'
import './tokens.css'
import './style.css'
import './connected.css'
import './phase5.css'
import { CanonicalHostGuard } from './components/canonical-host-guard'
import { getSiteUrl } from '../lib/config'

export const metadata = {
  title: 'SAMATVA · Universal neighbourhood commerce',
  description: 'One calm workspace for buying, selling, procuring and offering services.',
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover' as const,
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
