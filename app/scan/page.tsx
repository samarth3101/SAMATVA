import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, FileCheck2, ScanLine, ShieldCheck } from 'lucide-react'
import { getAuthContext } from '../../lib/dal'
import { ConnectedShell } from '../components/connected-shell'
import { ServiceUnavailable } from '../components/service-unavailable'

export const dynamic = 'force-dynamic'

export default async function ScanPage() {
  const auth = await getAuthContext()
  if (auth.state === 'unavailable') return <ServiceUnavailable reason={auth.reason} />
  if (auth.state === 'unauthenticated') redirect('/login?next=/scan')

  const hasShop = auth.ctx.shopWorkspaces.length > 0

  return (
    <>
      <ConnectedShell
        active="scan"
        workspaces={auth.ctx.workspaces}
        displayName={auth.ctx.profile.display_name}
      />
      <main className="container sam-page" style={{ maxWidth: 840 }}>
        <div>
          <span className="sam-eyebrow">DOCUMENT &amp; RECEIPT CAPTURE</span>
          <h1 style={{ fontFamily: 'var(--sam-font-display)', fontSize: 'var(--sam-text-3xl)', color: 'var(--sam-forest)' }}>
            Scan &amp; review documents
          </h1>
          <p>
            Capture supplier purchase orders or invoices privately. Every extracted line stays
            pending human verification before touching inventory or supplier claims.
          </p>
        </div>

        <div className="sam-grid-2">
          <section className="sam-card">
            <ScanLine size={24} color="var(--sam-forest)" />
            <h2>Check delivery &amp; invoice</h2>
            <p style={{ fontSize: 14 }}>
              Upload a PO photo and supplier invoice separately, resume saved drafts and verify
              physical unit counts before stock changes.
            </p>
            {hasShop ? (
              <Link href="/merchant?tab=1" className="sam-btn-primary">
                Open merchant scanner <ArrowRight size={15} />
              </Link>
            ) : (
              <Link href="/onboarding" className="sam-btn-secondary">
                Create a business workspace first <ArrowRight size={15} />
              </Link>
            )}
          </section>

          <section className="sam-card">
            <FileCheck2 size={24} color="var(--sam-forest)" />
            <h2>Private storage guarantees</h2>
            <p style={{ fontSize: 14 }}>
              Uploaded bill photos stay inside your organization’s private bucket, bound to the
              exact draft revision and cleared when discarded.
            </p>
            <div className="sam-context-strip">
              <ShieldCheck size={16} />
              <span>Zero live OCR credits consumed in simulation mode.</span>
            </div>
          </section>
        </div>
      </main>
    </>
  )
}
