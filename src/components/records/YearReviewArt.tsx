// Flat drawings for the year-in-review cards. Motion classes live in
// YearReviewDeck.module.css and only run once the card has flipped.

import type { CardArt } from '@/lib/yearReview'
import s from './YearReviewDeck.module.css'

const INK = '#1b1512', WOOD = '#e0b071', RED = '#b91c1c'

function Bat({ x, angle, className }: { x: number; angle: number; className: string }) {
  return (
    <g transform={`translate(${x} 132) rotate(${angle})`}>
      <g className={`${s.g} ${className}`}>
        <rect x="-6" y="-98" width="12" height="62" rx="5" fill={INK} />
        <path d="M-6-84h12M-6-72h12M-6-60h12" stroke={RED} strokeWidth="4" />
        <path d="M-17-38q17-10 34 0v108q-17 16-34 0z" fill={WOOD} />
        <path d="M3-43q8 1 14 5v108q-6 6-14 8z" fill="#bf8746" />
        <rect x="-17" y="-8" width="34" height="26" fill={RED} />
      </g>
    </g>
  )
}

function Ball({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <g className={`${s.g} ${s.fly}`}>
        <circle r="19" fill={RED} />
        <path d="M-9.5-16Q5 0-9.5 16" stroke="#fff" strokeWidth="3" strokeDasharray="3 3" fill="none" />
      </g>
    </g>
  )
}

function Cup() {
  return (
    <g className={`${s.g} ${s.grow}`}>
      <path d="M140 52h-42q-2 62 62 70M260 52h42q2 62-62 70" fill="none" stroke="#b45309" strokeWidth="13" strokeLinecap="round" />
      <path d="M134 24h132q2 110-66 126q-68-16-66-126z" fill="#f59e0b" />
      <path d="M200 24h66q2 110-66 126z" fill="#d97706" />
      <path d="M152 38q0 62 24 88" stroke="#fff3c4" strokeWidth="8" strokeLinecap="round" fill="none" />
      <path d="M190 146h20v30h-20z" fill="#b45309" />
      <rect x="156" y="174" width="88" height="34" rx="5" fill={INK} />
    </g>
  )
}

function Drawing({ art, figure }: { art: CardArt; figure: string }) {
  switch (art) {
    case 'bat':
      return <><path d="M215 150Q280 40 340 46" stroke="#fff" strokeWidth="5" strokeDasharray="2 13" strokeLinecap="round" fill="none" /><Bat x={165} angle={38} className={s.swingL} /><Ball x={322} y={46} /></>
    case 'pair':
      return <><Bat x={165} angle={32} className={s.swingL} /><Bat x={235} angle={-32} className={s.swingR} /><Ball x={200} y={38} /></>
    case 'bowl':
      return (
        <>
          <rect className={`${s.g} ${s.stumpL}`} x="164" y="82" width="12" height="122" rx="5" fill={WOOD} />
          <rect x="194" y="82" width="12" height="122" rx="5" fill={WOOD} />
          <rect className={`${s.g} ${s.stumpR}`} x="224" y="82" width="12" height="122" rx="5" fill={WOOD} />
          <g className={s.bails}>
            <rect x="150" y="38" width="36" height="9" rx="4" fill={INK} transform="rotate(-24 168 42)" />
            <rect x="216" y="30" width="36" height="9" rx="4" fill={INK} transform="rotate(28 234 34)" />
          </g>
          <Ball x={292} y={92} />
        </>
      )
    case 'shield':
      return (
        <>
          <g className={`${s.g} ${s.grow}`}>
            <path d="M200 22l82 26c4 82-20 134-82 164c-62-30-86-82-82-164z" fill={INK} />
            <path d="M200 38l67 21c3 68-17 110-67 135c-50-25-70-67-67-135z" fill={RED} />
            <path d="M200 38l67 21c3 68-17 110-67 135z" fill="#8f1212" />
          </g>
          {[179, 196, 213].map(x => <rect key={x} x={x} y="82" width="9" height="76" rx="4" fill={WOOD} />)}
        </>
      )
    case 'board':
      return (
        <>
          <path d="M110 150v70M290 150v70" stroke={INK} strokeWidth="12" />
          <rect x="70" y="36" width="260" height="130" rx="10" fill={INK} />
          <path d="M58 40L200 8l142 32z" fill={RED} />
          {Array.from(figure.split('/')[0]).map((d, i) => (
            <g key={i} className={`${s.g} ${s.grow}`} style={{ animationDelay: `${0.55 + i * 0.18}s` }}>
              <rect x={88 + i * 78} y="56" width="68" height="90" rx="6" fill="#f8f4ee" />
              <text x={122 + i * 78} y="126" className="font-rajdhani" fontWeight="700" fontSize="76" textAnchor="middle" fill="#1c1917">{d}</text>
            </g>
          ))}
        </>
      )
    case 'medal':
      return (
        <>
          <path d="M150-10l44 92h-34l-46-92zM250-10l-44 92h34l46-92z" fill={RED} />
          <path d="M250-10l-44 92h34l46-92z" fill="#8f1212" />
          <g className={`${s.g} ${s.pop}`}>
            <circle cx="200" cy="134" r="62" fill="#94a3b8" />
            <circle cx="200" cy="134" r="50" fill="#e2e8f0" />
            <path d="M200 84a50 50 0 010 100z" fill="#cbd5e1" />
            <text x="200" y="159" className="font-cinzel" fontWeight="900" fontSize="70" textAnchor="middle" fill="#334155">2</text>
          </g>
        </>
      )
    case 'road':
      return (
        <>
          <path d="M90 40h50v44h50M90 128h50V84M310 40h-50v44h-50M310 128h-50V84M200 84v60" fill="none" stroke={INK} strokeWidth="9" strokeLinejoin="round" strokeLinecap="round" />
          {[[90, 40], [90, 128], [310, 40], [310, 128]].map(([x, y]) => <circle key={`${x}-${y}`} className={`${s.g} ${s.pop}`} cx={x} cy={y} r="17" fill={RED} />)}
          <g transform="translate(126 112) scale(.37 .46)"><Cup /></g>
        </>
      )
    case 'cup':
      return <Cup />
  }
}

export function YearReviewArt({ art, figure }: { art: CardArt; figure: string }) {
  return (
    <svg viewBox="55 -4 290 224" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <path d="M-400 205Q200 165 800 205V600H-400z" fill={INK} opacity=".16" />
      <Drawing art={art} figure={figure} />
    </svg>
  )
}
