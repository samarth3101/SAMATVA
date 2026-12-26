# SAMATVA Design System (Phase 5D)

SAMATVA uses one calm, original design language across personal browsing, retail business workspaces, wholesale suppliers and service providers. It prioritizes clarity, restraint, consistent geometry, Devanagari legibility and safe-area-aware mobile ergonomics.

## 1. Visual Foundations

Source of truth: [`app/tokens.css`](../app/tokens.css) and [`app/phase5.css`](../app/phase5.css), layered over legacy [`app/style.css`](../app/style.css) and [`app/connected.css`](../app/connected.css).

### Semantic Colour Palette
| Token | Value | Purpose |
| --- | --- | --- |
| `--sam-forest` | `#123d30` | Primary brand identity, active navigation, primary CTAs, hero bands |
| `--sam-forest-hover` | `#0e3126` | Hover state for forest controls |
| `--sam-forest-soft` | `#e8efe9` | Active mobile island pill, soft success/status fills |
| `--sam-ivory` | `#f6f4ee` | Page canvas background |
| `--sam-ivory-warm` | `#f2efe7` | Subtle tinted strips, chips, desktop navigation track |
| `--sam-surface` | `#ffffff` | Primary elevated cards, sheets and menus |
| `--sam-gold` | `#e8c474` | Warm highlight accent (Voice icon, hero primary button) |
| `--sam-gold-deep` | `#856010` | Accessible eyebrow text & simulation notice ink |
| `--sam-ok` / `--sam-warn` / `--sam-err` / `--sam-info` | `#1b6b46` / `#8a5600` / `#a4262c` / `#1f5468` | Semantic status badges and alerts |

### Typography
- Display headings: `Fraunces` with `Noto Serif Devanagari` and `Georgia` fallbacks (`--sam-font-display`).
- Interface & body copy: `DM Sans` with `Noto Sans Devanagari`, `Kohinoor Devanagari` and `Devanagari Sangam MN` fallbacks (`--sam-font-sans`).
- Clear type scale from `--sam-text-xs` (`0.75rem`) to fluid `--sam-text-3xl` (`clamp(1.75rem, 3.8vw, 2.5rem)`).

### Spacing (4px base)
`--sam-space-1` (`4px`), `--sam-space-2` (`8px`), `--sam-space-3` (`12px`), `--sam-space-4` (`16px`), `--sam-space-5` (`20px`), `--sam-space-6` (`24px`), `--sam-space-8` (`32px`), `--sam-space-10` (`40px`), `--sam-space-12` (`48px`), `--sam-space-16` (`64px`).

### Consistent Curvature & Radii
| Component Class | Token | Radius |
| --- | --- | --- |
| Small controls & compact badges | `--sam-radius-sm` | `12px` |
| Standard buttons, inputs, context strips | `--sam-radius-md` | `16px` |
| Cards & primary workspace panels | `--sam-radius-lg` | `24px` |
| Hero panels, modal dialogs & bottom sheets | `--sam-radius-xl` | `32px` |
| Pills, workspace switcher, floating island nav | `--sam-radius-pill` | `999px` |

## 2. Floating Island Navigation (`<= 960px`)

Implemented in [`app/components/floating-island-nav.tsx`](../app/components/floating-island-nav.tsx):
- Centered capsule (`width: min(390px, 100%)`, `height: 68px`), horizontal margin `16px`, safe-area-aware bottom offset `calc(14px + env(safe-area-inset-bottom, 0px))`.
- Translucent frosted surface (`backdrop-filter: blur(18px) saturate(140%)`) with an explicit opaque `#ffffff` fallback via `@supports (backdrop-filter: blur(14px))`.
- Five balanced actions: **Home · Explore · Voice · Activity · Scan**.
- Every interactive entry satisfies `min-height: 44px; min-width: 44px`.
- Central **Voice** action opens a bottom sheet with honest simulation status (`data-state="disabled"` when `SAMATVA_DISABLE_SARVAM=1`), error recovery (`data-state="error"`), and typed routing to `/market?ask=...` or `/explore?q=...`.
- Page `body` reserves bottom clearance (`--sam-island-clearance`) so the island never overlaps primary actions or scrolling content.

On desktop (`> 960px`), [`app/components/connected-shell.tsx`](../app/components/connected-shell.tsx) switches smoothly to a sticky frosted horizontal header with pill navigation, an always-visible verified workspace switcher (`Personal · {name}` + every org), and the realtime sync status indicator.

## 3. Accessibility & Motion
- `prefers-reduced-motion: reduce` collapses transition/animation durations globally in `app/tokens.css`.
- Visible keyboard focus outlines (`:focus-visible`) inherited across all controls.
- Verified with zero horizontal overflow at `320px`, `390px`, `430px`, `768px` and `1440px`.
- Screen-reader labels provided for icon-only buttons, status alerts (`role="status"`, `aria-live="polite"`), and modal sheets (`role="dialog"`, `aria-modal="true"`, Escape-to-close).

## 4. Phase 6 Scoped Surface & Interaction System

Source of truth: [`app/phase6.css`](../app/phase6.css), imported exclusively by `ConnectedShell` (never loaded on the public landing page `/`). All classes use the `.p6-*` prefix to avoid global style collisions with legacy CSS (including overriding the inherited `61%` `<form>` width strictly on `.p6-composer-card` and `.p6-correction-form`).

- **Header:** Single-row sticky desktop bar (`Home · Explore · Trade · Activity · Workspace ▾ · Account`) with separate workspace/capability pill (`{Org} · Selling` vs `{Org} · Supplying`) and compact language selector (`EN` / `हिं` / `मर`).
- **Mobile floating island:** Five consistent `>= 44×44 px` positions (`Home · Explore · Ask · Activity · Scan`). Opening the **Ask** sheet sets `body[data-modal-open="true"]` so the island hides safely behind the dialog and returns focus on Escape/close.
- **Plain-language copy & localization:** `lib/i18n.ts` localizes Home, Ask, Activity, Scan, statuses, and controls in English, Hindi, and Marathi while keeping a discreet expandable `Sample AI` indicator in simulation mode.
- **Zero-overflow mobile review:** Grid children enforce `min-width: 0; max-width: 100%;` and action buttons wrap cleanly (`overflow-wrap: anywhere`) so Devanagari phrases, long shop names, and IST date-confirmation chips stay legible at `320 px` and `390 px`.
- **Tabular numerals:** Financial totals and quantity steppers use `font-variant-numeric: tabular-nums` and Indian rupee grouping (`₹1,350`).
