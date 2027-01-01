'use client'
// Full-screen, swipeable year in review. Each card lands showing the old record,
// flips by itself to the new one, counts the figure up and throws confetti.
// Tap flips it back; arrows, Back/Next and the closing list also move the deck.
// With reduced motion the cards open already flipped and nothing animates.
// See .claude/rules/features/year-in-review.md.

import { useCallback, useEffect, useRef, useState } from 'react'
import { BackButton } from '@/components/ui/BackButton'
import { YearReviewArt } from '@/components/records/YearReviewArt'
import { prefersReducedMotion } from '@/lib/motion'
import { shortDate, splitFigure, type ReviewCard, type REVIEW_2026 } from '@/lib/yearReview'
import s from './YearReviewDeck.module.css'

const FLIP_AFTER_MS = 1700
const COUNT_DELAY_MS = 450
const COUNT_MS = 900
const COLOURS = ['#fbbf24', '#ffffff', '#ef4444', '#60a5fa', '#34d399']
const LOGO = '/images/logo-128.png'

const cx = (...c: (string | false)[]) => c.filter(Boolean).join(' ')

// One burst from both lower corners. Returns a stop function.
function throwConfetti(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx || prefersReducedMotion()) return () => {}
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth, h = canvas.clientHeight
  canvas.width = w * dpr
  canvas.height = h * dpr
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const bits = Array.from({ length: 130 }, (_, i) => ({
    x: i % 2 ? 0 : w, y: h * 0.75,
    vx: (i % 2 ? 1 : -1) * (2 + Math.random() * w / 75), vy: -(7 + Math.random() * h / 62),
    spin: Math.random() * 6, size: 6 + Math.random() * 7, colour: COLOURS[i % COLOURS.length],
  }))
  let frame = 0, last = 0, raf = 0
  const draw = (t: number) => {
    if (t - last >= 15) {   // cap near 60 steps a second on 120Hz screens
      last = t
      frame++
      ctx.clearRect(0, 0, w, h)
      for (const b of bits) {
        b.x += b.vx; b.y += b.vy; b.vy += 0.32; b.vx *= 0.985; b.spin += 0.14
        ctx.save()
        ctx.translate(b.x, b.y)
        ctx.rotate(b.spin)
        ctx.scale(1, Math.cos(b.spin * 2))
        ctx.fillStyle = b.colour
        ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2)
        ctx.restore()
      }
    }
    if (frame < 190) raf = requestAnimationFrame(draw)
    else ctx.clearRect(0, 0, w, h)
  }
  raf = requestAnimationFrame(draw)
  return () => { cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h) }
}

// Counts up each time `run` turns true; shows the final figure otherwise.
function Figure({ value, run }: { value: string; run: boolean }) {
  const [shown, setShown] = useState(value)
  useEffect(() => {
    if (!run || prefersReducedMotion()) { setShown(value); return }
    const { n, rest } = splitFigure(value)
    setShown('0')
    let raf = 0
    const start = performance.now() + COUNT_DELAY_MS
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / COUNT_MS))
      setShown(p < 1 ? String(Math.round(n * (1 - (1 - p) ** 3))) : `${n}${rest}`)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [run, value])
  return <span className={`${s.figure} font-cinzel`}>{shown}</span>
}

function cardLabel(c: ReviewCard): string {
  return c.kind === 'record'
    ? `${c.format} ${c.title}: ${c.figure}, ${c.holder}, vs ${c.opponent}, ${shortDate(c.date)}. Previous record ${c.old}. Tap to flip.`
    : `${c.title}: ${c.figure}. ${c.rows.map(r => r.join(', ')).join('. ')}. Tap to flip.`
}

function FlashCard({ card, won, onFlip }: { card: ReviewCard; won: boolean; onFlip: () => void }) {
  return (
    <button type="button" className={s.flip} onClick={onFlip} aria-label={cardLabel(card)}>
      <span className={s.inner}>
        <span className={cx(s.face, s.front, card.kind === 'season' && s.teaser)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO} alt="" />
          <span className={`${s.title} font-cinzel`}>{card.title}</span>
          {card.kind === 'record' ? (
            <>
              <span>{card.format} record going into 2026</span>
              <span className={`${s.oldFigure} font-cinzel`}>{card.old}</span>
              <span>{card.oldBy}</span>
              {card.stood && <span>Stood for {card.stood}</span>}
            </>
          ) : <span>{card.teaser}</span>}
        </span>
        <span className={cx(s.face, s.back)}>
          <span className={s.art}><YearReviewArt art={card.art} figure={card.figure} /></span>
          <span className={s.text}>
            <span className={`${s.title} font-cinzel`}>{card.title}, {card.kind === 'record' ? card.format : '2026'}</span>
            <Figure value={card.figure} run={won} />
            {card.detail && <span className={s.muted}>{card.detail}</span>}
            {card.kind === 'record' ? (
              <>
                <span className={s.holder}>{card.holder}</span>
                <span className={s.muted}>vs {card.opponent}, {shortDate(card.date)}</span>
                <span className={s.beat}>
                  {card.timesBroken
                    ? `Broken ${card.timesBroken} in 2026, from ${card.old}`
                    : `Beat ${card.old}${card.stood ? `, which stood ${card.stood}` : ''}`}
                </span>
              </>
            ) : (
              <span className={s.rows}>
                {card.rows.map(([name, result]) => <span key={name}><b>{name}</b><span>{result}</span></span>)}
              </span>
            )}
          </span>
        </span>
      </span>
    </button>
  )
}

export function YearReviewDeck({ review }: { review: typeof REVIEW_2026 }) {
  const { cards, year, matches, wins } = review
  const recordCount = cards.filter(c => c.kind === 'record').length
  const last = cards.length + 1              // 0 = cover, 1..n = cards, last = closing list
  const [cur, setCur] = useState(0)
  const [won, setWon] = useState(false)
  const deck = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const isCard = cur > 0 && cur < last

  const go = useCallback((i: number) => {
    const to = Math.max(0, Math.min(last, i))
    const el = deck.current
    if (!el) return
    const smooth = Math.abs(to * el.clientWidth - el.scrollLeft) < el.clientWidth * 1.5 && !prefersReducedMotion()
    el.scrollTo({ left: to * el.clientWidth, behavior: smooth ? 'smooth' : 'auto' })
  }, [last])

  // Swipes, buttons and keys all just scroll; the visible slide sets the state.
  useEffect(() => {
    const el = deck.current
    if (!el) return
    const slides = Array.from(el.children)
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { setCur(slides.indexOf(e.target)) }
    }, { root: el, threshold: 0.61 })
    slides.forEach(x => io.observe(x))
    return () => io.disconnect()
  }, [])

  // Off-screen slides leave the tab order and the accessibility tree.
  useEffect(() => {
    Array.from(deck.current?.children ?? []).forEach((x, i) => { (x as HTMLElement).inert = i !== cur })
  }, [cur])

  // Each card lands on its front and turns itself over.
  useEffect(() => {
    setWon(false)
    if (!isCard) return
    const t = setTimeout(() => setWon(true), prefersReducedMotion() ? 0 : FLIP_AFTER_MS)
    return () => clearTimeout(t)
  }, [cur, isCard])

  useEffect(() => {
    if (isCard && !won) return
    let stop = () => {}
    const t = setTimeout(() => { if (canvas.current) stop = throwConfetti(canvas.current) }, COUNT_DELAY_MS)
    return () => { clearTimeout(t); stop() }
  }, [cur, isCard, won])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault()
      go(cur + (e.key === 'ArrowRight' ? 1 : -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cur, go])

  return (
    <main className={`${s.root} font-rajdhani`}>
      <div className={s.bars} aria-hidden="true">
        {Array.from({ length: last + 1 }, (_, i) => <i key={i} className={i <= cur ? s.done : undefined} />)}
      </div>
      <div className={s.exit}><BackButton fallbackHref="/records" fallbackLabel="Record Book" /></div>

      <div ref={deck} className={s.deck}>
        <section className={cx(s.slide, s.crest, cur === 0 && s.on)}>
          <div className={s.cover}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={LOGO} alt="Spartans crest" />
            <h1 className="font-cinzel">{year}</h1>
            <p>{recordCount} club records, seven knockout runs and two trophies.</p>
          </div>
        </section>

        {cards.map((c, i) => (
          <section key={i} className={cx(s.slide, s[c.tone], cur === i + 1 && s.on, cur === i + 1 && won && s.won)}>
            <FlashCard card={c} won={cur === i + 1 && won} onFlip={() => setWon(v => !v)} />
          </section>
        ))}

        <section className={cx(s.slide, s.crest, cur === last && s.on)}>
          <div className={s.end}>
            <h1 className="font-cinzel">{recordCount} records, 2 trophies</h1>
            <p>{matches} matches, {wins} wins. Tap a line to see its card again.</p>
            <ul>
              {cards.map((c, i) => (
                <li key={i}>
                  <button type="button" onClick={() => go(i + 1)}>
                    <span>{c.title}{c.kind === 'record' && `, ${c.format}`}<small>{c.kind === 'record' ? c.holder : c.summary}</small></span>
                    <b className="font-cinzel">{c.figure}</b>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      <canvas ref={canvas} className={s.confetti} aria-hidden="true" />
      <nav className={s.nav} aria-label="Cards">
        {cur > 0 && <button type="button" onClick={() => go(cur - 1)}>Back</button>}
        {isCard && <span aria-live="polite">{cur} of {cards.length}</span>}
        <button type="button" onClick={() => go(cur === last ? 0 : cur + 1)}>{cur === last ? 'Replay' : cur ? 'Next' : 'Start'}</button>
      </nav>
    </main>
  )
}
