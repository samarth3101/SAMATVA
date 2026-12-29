import { Search } from 'lucide-react'
import { place, type Actor } from '../../lib/world/model'
export const contains = (query: string, ...values: string[]) =>
  query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((q) => values.join(' ').toLowerCase().includes(q))
export const qty = (n: number) => n.toLocaleString('en-IN')
const art: Record<string, string> = {
  Retail: 'bag',
  Stays: 'shop',
  Food: 'restaurant',
  Supply: 'van',
  Institutions: 'books',
  Services: 'tool',
  Operations: 'van',
  Customers: 'plant',
}
export function Person({ a }: { a: Actor }) {
  return (
    <span className="sw-person">
      <img width={38} height={38} src={'/design/' + art[a.group] + '.svg'} alt="" />
      <span>
        <b>{a.name}</b>
        <small>
          {a.kind} · {place(a.market).area}
        </small>
      </span>
    </span>
  )
}
export function SearchBox({ value, set, hint }: { value: string; set: (s: string) => void; hint: string }) {
  return (
    <label className="sw-search">
      <Search size={17} />
      <input
        type="search"
        aria-label={hint}
        placeholder={hint}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
export function Pager({ total, limit, more }: { total: number; limit: number; more: () => void }) {
  if (!total) return <p className="sw-note">No matches. Try another search or change a filter.</p>
  return total > limit ? (
    <button className="sw-more" onClick={more}>
      Show more · {qty(total - limit)} remaining
    </button>
  ) : null
}
