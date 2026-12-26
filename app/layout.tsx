import '@fontsource/dm-sans/latin-400.css'
import '@fontsource/dm-sans/latin-500.css'
import '@fontsource/dm-sans/latin-600.css'
import '@fontsource/dm-sans/latin-700.css'
import '@fontsource/fraunces/latin-300.css'
import '@fontsource/fraunces/latin-400.css'
import '@fontsource/fraunces/latin-500.css'
import './tokens.css'
import './style.css'
import './connected.css'
import './phase5.css'
import './phase6.css'
import './design-system.css'
import { IslandHost } from './components/island-host'
import { CanonicalHostGuard } from './components/canonical-host-guard'
import { getSiteUrl } from '../lib/config'

export const metadata = {
  title: 'SAMATVA · One identity. One connected ecosystem.',
  description: 'One place to buy, sell, procure and offer services across languages.',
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
        <IslandHost>{children}</IslandHost>
      </body>
    </html>
  )
}
