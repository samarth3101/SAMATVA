import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'

/** Locked SAMATVA brand mark — renders unchanged SVG masters from public/brand/. */
export function SamatvaBrandMark({
  variant = 'indigo',
  size = 34,
  className = '',
}: {
  variant?: 'indigo' | 'white'
  size?: number
  className?: string
}) {
  return (
    <img
      src={variant === 'white' ? '/brand/samatva-white.svg' : '/brand/samatva-indigo.svg'}
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      className={`sam-brand-mark ${className}`.trim()}
    />
  )
}

export function SamatvaLogo({
  href = '/home',
  variant = 'indigo',
  size = 34,
  wordmarkColor,
}: {
  href?: string
  variant?: 'indigo' | 'white'
  size?: number
  wordmarkColor?: string
}) {
  return (
    <Link href={href} className="sam-brand-link" aria-label="SAMATVA">
      <SamatvaBrandMark variant={variant} size={size} />
      <span
        className="sam-brand-word"
        style={wordmarkColor ? { color: wordmarkColor } : undefined}
      >
        SAMATVA
      </span>
    </Link>
  )
}

export function AuthScreen({ children }: { children: React.ReactNode }) {
  return (
    <main className="sam-login">
      <SamatvaLogo href="/" />
      {children}
    </main>
  )
}

/** Dusk hero container with optional clipped Pune panorama (desktop) and orbital arcs. */
export function DuskHero({
  tone = 'personal',
  panorama = false,
  showArcs = true,
  children,
}: {
  tone?: 'personal' | 'retail' | 'service'
  panorama?: boolean
  showArcs?: boolean
  children: React.ReactNode
}) {
  return (
    <section
      className="sam-dusk-hero"
      data-tone={tone}
      data-has-panorama={panorama ? 'true' : 'false'}
    >
      <div className="sam-dusk-hero-media" aria-hidden="true">
        {panorama && (
          <>
            <img
              src="/design/pune.png"
              alt=""
              width={2172}
              height={724}
              aria-hidden="true"
              className="sam-dusk-hero-img"
            />
            <div className="sam-dusk-hero-scrim" aria-hidden="true" />
          </>
        )}
        {showArcs && (
          <img
            src="/design/arcs.svg"
            alt=""
            width={360}
            height={240}
            aria-hidden="true"
            className="sam-dusk-hero-arcs"
            style={panorama ? { maxWidth: 420, opacity: 0.45 } : undefined}
          />
        )}
      </div>
      <div className="sam-dusk-hero-inner">{children}</div>
    </section>
  )
}

/** Illustrated action card shared by Home, Explore and Scan. */
export function PastelActionCard({
  href,
  tone,
  art,
  title,
  subtitle,
}: {
  href: string
  tone: 'indigo' | 'clay' | 'leaf' | 'sky' | 'blush' | 'lavender'
  art: 'bag' | 'tool' | 'shop' | 'manage' | 'growth' | 'books' | 'bind' | 'van' | 'plant' | 'binders' | 'bricks' | 'restaurant'
  title: string
  subtitle?: string
}) {
  return (
    <Link href={href} className="sam-pastel-card" data-tone={tone}>
      <img
        src={`/design/${art}.svg`}
        alt=""
        width={88}
        height={88}
        aria-hidden="true"
        className="sam-pastel-art"
      />
      <span className="sam-pastel-body">
        <strong>{title}</strong>
        {subtitle && <small>{subtitle}</small>}
      </span>
      <ArrowUpRight size={18} aria-hidden="true" className="sam-pastel-arrow" />
    </Link>
  )
}

/** Visual comparison bar (e.g. Ordered 6 x 250 g vs Billed 12 x 125 g) matching approved 10.04 layout. */
export function PackComparisonVisual({
  orderedCount,
  orderedLabel,
  billedCount,
  billedLabel,
  caption,
}: {
  orderedCount: number
  orderedLabel: string
  billedCount: number
  billedLabel: string
  caption?: string
}) {
  const safeOrdered = Math.min(20, Math.max(0, Math.round(orderedCount)))
  const safeBilled = Math.min(20, Math.max(0, Math.round(billedCount)))
  return (
    <div className="sam-pack-compare" role="img" aria-label={`Ordered ${orderedLabel}, billed ${billedLabel}${caption ? `. ${caption}` : ''}`}>
      <div className="sam-pack-row">
        <span className="sam-pack-row-label">Ordered</span>
        <div className="sam-pack-blocks" aria-hidden="true">
          {Array.from({ length: safeOrdered }).map((_, i) => (
            <span key={`o-${i}`} className="sam-pack-block" />
          ))}
        </div>
        <span className="sam-pack-summary">{orderedLabel}</span>
      </div>
      <div className="sam-pack-row">
        <span className="sam-pack-row-label">Billed</span>
        <div className="sam-pack-blocks" aria-hidden="true">
          {Array.from({ length: safeBilled }).map((_, i) => (
            <span key={`b-${i}`} className="sam-pack-block" data-variant="billed" />
          ))}
        </div>
        <span className="sam-pack-summary">{billedLabel}</span>
      </div>
      {caption && (
        <small style={{ color: 'rgb(255 255 255 / 78%)', fontSize: 12 }}>
          {caption}
        </small>
      )}
    </div>
  )
}

/** Illustrated Kothrud locality map preview with accessible equivalent list.
 * Only renders real authorized records passed via `items` — never hardcoded distances or fake providers.
 */
export function AroundYouMapCard({
  items,
  onSelect,
  emptyText = 'Explore local shops and service providers.',
}: {
  onSelect?: (href: string) => void
  items: Array<{ id: string; label: string; subtitle?: string; href: string; art?: 'shop' | 'books' | 'bind' | 'plant' }>
  emptyText?: string
}) {
  const pinPositions = [
    { left: '24%', top: '42%' },
    { left: '74%', top: '38%' },
    { left: '52%', top: '72%' },
  ]
  const pins = items.slice(0, pinPositions.length)

  return (
    <div className="sam-map-card">
      <div className="sam-map-stage">
        <span className="map-disclosure">Illustrative map</span>
        <img
          src="/design/map.svg"
          alt=""
          width={520}
          height={280}
          aria-hidden="true"
          className="sam-map-svg"
        />
        {pins.length > 0 && (
          <div className="sam-map-pins" aria-hidden="true">
            {pins.map((item, idx) => (
              <Link
                key={item.id}
                href={item.href}
                onNavigate={onSelect ? event => { event.preventDefault(); onSelect(item.href) } : undefined}
                className="sam-map-pin"
                style={pinPositions[idx]}
                tabIndex={-1}
              >
                <img
                  src={`/design/${item.art ?? (idx === 1 ? 'bind' : idx === 2 ? 'plant' : 'shop')}.svg`}
                  alt=""
                  width={20}
                  height={20}
                  style={{ flex: 'none' }}
                />
                <span>{item.label}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
      <div className="sam-map-list" role="region" aria-label="Nearby directory list">
        {items.length === 0 ? (
          <div className="sam-map-list-row">
            <span style={{ color: 'var(--sam-ink-muted)', fontSize: 13.5 }}>{emptyText}</span>
            <Link href="/explore" className="sam-section-link">Explore</Link>
          </div>
        ) : (
          items.map((item) => (
            <Link key={item.id} href={item.href} className="sam-map-list-row"
              onNavigate={onSelect ? event => { event.preventDefault(); onSelect(item.href) } : undefined}>
              <span>
                <strong style={{ display: 'block', fontSize: 14 }}>{item.label}</strong>
                {item.subtitle && (
                  <small style={{ color: 'var(--sam-ink-muted)', fontSize: 12.5 }}>{item.subtitle}</small>
                )}
              </span>
              <ArrowUpRight size={16} aria-hidden="true" style={{ color: 'var(--sam-ink-muted)' }} />
            </Link>
          ))
        )}
      </div>
    </div>
  )
}
