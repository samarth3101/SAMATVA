const sprig = (
  <g>
    <path
      d="M0 0Q-12 -30 0 -51M0 0Q9 -37 16 -41M0 0Q-8 -22 -21 -36"
      stroke="#578536"
      strokeWidth="2"
      fill="none"
    />
    {[
      [-20, -36],
      [-5, -45],
      [12, -33],
      [0, -26],
      [18, -43],
      [-13, -24],
      [1, -54],
    ].map(([x, y], j) => (
      <path
        key={j}
        transform={'translate(' + x + ' ' + y + ') rotate(' + j * 52 + ')'}
        d="M0 8C-16 2 -9 -6 -6 -4C-5 -15 5 -11 5 -5C16 -8 13 4 0 8"
        fill={['#478332', '#66a642', '#86b341'][j % 3]}
      />
    ))}
  </g>
)
const tomato = (
  <g>
    <path d="M0-17C-31-28-32 19-5 21C27 25 32-26 0-17" fill="#df4526" />
    <ellipse cx="-4" cy="-2" rx="18" ry="16" fill="#f25e37" />
    <path d="M-10-15L-1-17L0-24L3-17L13-18L5-14L8-9L0-13L-9-8L-5-14Z" fill="#466d32" />
    <ellipse cx="-14" cy="-6" rx="4" ry="2" fill="#ffa978" transform="rotate(-32 -14 -6)" />
  </g>
)
const potato = (
  <g>
    <path d="M-26 1C-22-19 13-24 23-9C39 17-32 31-26 1" fill="#bc7838" />
    <ellipse cx="-2" cy="-3" rx="24" ry="14" fill="#e2aa58" />
    <path
      d="M-17 -5h2m11 8h1m10-14h2m6 10h2"
      stroke="#925d37"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </g>
)
const onion = (
  <g>
    <path d="M1-31Q0-18 15-10C36 11 3 33-16 15Q-32 1-10-14L-4-30" fill="#a44a70" />
    <path d="M0-23Q-24 5-3 19Q15 20 13 1Z" fill="#cb7591" />
    <path d="M0-19Q-13-4-8 9" stroke="#edb1bb" strokeWidth="3" fill="none" />
    <path d="M-4-23l1-10 6 4-3 6" fill="#99733e" />
  </g>
)
const cube = (
  <g>
    <path d="M-15-7L3-15L17-9L0 0Z" fill="#fffcde" />
    <path d="M-15-7L0 0V16L-15 9Z" fill="#f0d190" />
    <path d="M17-9L0 0V16L17 7Z" fill="#dfb46e" />
    <path
      d="M-9 3h1M6 7h1M3-8h1"
      stroke="#bc9655"
      strokeLinecap="round"
      strokeWidth="2"
      opacity=".45"
    />
  </g>
)
export default function Produce({
  i,
  categorySlug,
  itemKind = 'product',
}: {
  i: number
  categorySlug?: string | null
  itemKind?: 'product' | 'service'
}) {
  const isTea = itemKind === 'product' && (i === 8 || i === 9)
  const isDynamic = itemKind === 'service' || i >= 10
  return (
    <svg className="produce" aria-hidden viewBox="0 0 120 90">
      <ellipse cx="60" cy="73" rx="37" ry="6" fill="#633513" opacity=".1" />
      {itemKind === 'product' && i === 0 &&
        [
          [60, 41],
          [38, 54],
          [76, 57],
          [56, 65],
          [57, 32],
        ].map(([x, y], n) => (
          <g key={n} transform={'translate(' + x + ' ' + y + ')'}>
            {cube}
          </g>
        ))}
      {itemKind === 'product' && i === 1 && (
        <>
          <g transform="translate(48 40) rotate(-15)">{tomato}</g>
          <g transform="translate(73 56) rotate(18)">{tomato}</g>
        </>
      )}
      {itemKind === 'product' && i === 2 && (
        <>
          <g transform="translate(44 46) rotate(-19)">{onion}</g>
          <g transform="translate(72 56) rotate(16)">{onion}</g>
        </>
      )}
      {itemKind === 'product' && i === 3 && (
        <g transform="translate(39 78) rotate(32)">
          {sprig}
          <g transform="rotate(-20)">{sprig}</g>
          <g transform="rotate(15)">{sprig}</g>
          <path d="M-7-13H7" stroke="#cf7637" strokeWidth="5" />
        </g>
      )}
      {itemKind === 'product' && i === 4 && (
        <>
          <g transform="translate(46 40) rotate(-20)">{potato}</g>
          <g transform="translate(71 57) rotate(20)">{potato}</g>
        </>
      )}
      {itemKind === 'product' && i === 5 && (
        <g transform="rotate(-21 60 46)">
          <path d="M14 39Q65 5 107 39Q55 101 14 39" fill="#4c8434" />
          {[29, 45, 61, 77, 93].map((x, j) => (
            <circle key={x} cx={x} cy={44 - (j - 2) ** 2} r="9" stroke="#52943a" fill="#a6cd51" />
          ))}
          <path d="M14 39Q65 77 107 39Q53 96 14 39" fill="#81b334" />
        </g>
      )}
      {itemKind === 'product' && i === 6 && (
        <g transform="rotate(8 60 45)">
          <path d="M35 15H85L82 63L86 76H34L38 63Z" fill="#b54227" />
          <path d="M36 21H84M36 70H84" stroke="#f5af55" strokeWidth="4" />
          <circle cx="60" cy="45" r="18" fill="#f8d78d" />
          <path d="M60 30L64 41L75 45L64 49L60 60L56 49L45 45L56 41Z" fill="#973319" />
        </g>
      )}
      {itemKind === 'product' && i === 7 && (
        <>
          <path
            d="M52 20H68V28Q82 32 78 47V71Q78 78 60 78Q42 78 42 71V44Q39 32 52 28Z"
            fill="#e9a635"
          />
          <rect x="50" y="11" width="20" height="11" rx="3" fill="#42724e" />
          <path d="M46 40H74V65H46Z" fill="#fff0c5" />
          <circle cx="60" cy="52" r="9" fill="#f6bc33" />
          <circle cx="60" cy="52" r="5" fill="#945535" />
        </>
      )}
      {isTea && (
        <g transform={i === 8 ? 'translate(10 14) scale(.83)' : 'rotate(-5 60 45)'}>
          <path d="M35 10H85L82 66L86 78H34L38 66Z" fill={i === 8 ? '#24704d' : '#92452d'} />
          <path d="M36 16H84M36 72H84" stroke="#edc187" strokeWidth="3" />
          <rect x="39" y="23" width="42" height="42" rx="4" fill="#fff2cf" />
          <path d="M60 50Q38 46 46 34Q57 37 60 50Q59 30 75 30Q75 45 60 50" fill="#56883f" />
          <text x="60" y="60" fontSize="10" fontWeight="700" textAnchor="middle" fill="#234533">
            TEA
          </text>
        </g>
      )}
      {isDynamic && itemKind === 'service' && (
        <g>
          <rect x="34" y="18" width="52" height="52" rx="14" fill="#e6f1f5" stroke="#1f5468" strokeWidth="2.5" />
          <circle cx="60" cy="44" r="13" fill="none" stroke="#1f5468" strokeWidth="3" />
          <path d="M60 36V44L66 48" stroke="#1f5468" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </g>
      )}
      {isDynamic && itemKind !== 'service' && categorySlug === 'stationery' && (
        <g transform="rotate(-4 60 45)">
          <rect x="36" y="15" width="48" height="58" rx="6" fill="#123d30" />
          <rect x="44" y="15" width="38" height="58" rx="4" fill="#fbf3df" />
          <path d="M51 29H75M51 39H75M51 49H75M51 59H69" stroke="#c8d2c7" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="40" cy="26" r="2.5" fill="#e8c474" />
          <circle cx="40" cy="44" r="2.5" fill="#e8c474" />
          <circle cx="40" cy="62" r="2.5" fill="#e8c474" />
        </g>
      )}
      {isDynamic && itemKind !== 'service' && categorySlug === 'construction' && (
        <g>
          <path d="M34 28L60 18L86 28V64L60 74L34 64Z" fill="#d9d5cc" stroke="#5d6f67" strokeWidth="2" />
          <path d="M34 44H86" stroke="#856010" strokeWidth="6" />
          <rect x="46" y="39" width="28" height="10" rx="2" fill="#fbf3df" />
        </g>
      )}
      {isDynamic && itemKind !== 'service' && categorySlug === 'restaurant' && (
        <g>
          <path d="M38 22Q60 14 82 22L79 68Q60 75 41 68Z" fill="#f0d9a8" stroke="#99733e" strokeWidth="2" />
          <path d="M38 26H82" stroke="#123d30" strokeWidth="4" />
          <ellipse cx="60" cy="48" rx="14" ry="8" fill="#fffaf0" />
        </g>
      )}
      {isDynamic &&
        itemKind !== 'service' &&
        categorySlug !== 'stationery' &&
        categorySlug !== 'construction' &&
        categorySlug !== 'restaurant' && (
          <g>
            <path d="M32 32L60 18L88 32L60 46Z" fill="#e8efe9" stroke="#123d30" strokeWidth="2" />
            <path d="M32 32V62L60 76V46Z" fill="#dfe5de" stroke="#123d30" strokeWidth="2" />
            <path d="M88 32V62L60 76V46Z" fill="#c8d2c7" stroke="#123d30" strokeWidth="2" />
          </g>
        )}
    </svg>
  )
}
