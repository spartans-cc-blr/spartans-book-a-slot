'use client'
// A player's 2026 as a swipeable deck. Each card is a canvas drawn by
// playerYearDraw.ts, and sharing sends that same card on its own, as a short
// video of its animation or as a picture, both sized for an Instagram story. See .claude/rules/features/player-year-in-review.md.

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Cinzel, Rajdhani } from 'next/font/google'
import { BackButton } from '@/components/ui/BackButton'
import { throwConfetti, useCardDeck } from '@/components/records/useCardDeck'
import { CREST_SRC } from '@/lib/crest'
import { prefersReducedMotion } from '@/lib/motion'
import type { PlayerYear, YearCard } from '@/lib/playerYearCore'
import { CARD_H, CARD_W, ENTER_MS, SETTLED_MS, TONES, cardText, drawYearCard, type CardAssets } from '@/lib/playerYearDraw'
import { CONFETTI_DELAY_MS, SOUND, canMakeVideo, makeCardVideo } from '@/lib/playerYearVideo'
import deckStyles from '@/components/records/YearReviewDeck.module.css'
import s from './PlayerYearDeck.module.css'

// A canvas needs the real family names, which next/font generates, so the cards
// load their own fonts instead of using the site's --font-* variables.
const cinzel = Cinzel({ subsets: ['latin'], weight: '900', preload: false })
const rajdhani = Rajdhani({ subsets: ['latin'], weight: ['600', '700'], preload: false })

const VIDEO_LIMIT_MS = 30_000

type Format = 'video' | 'picture'

async function loadAssets(): Promise<CardAssets> {
  const display = cinzel.style.fontFamily, body = rajdhani.style.fontFamily
  const crest = new Image()
  crest.src = CREST_SRC
  // A canvas draws with whatever is loaded right now, so wait for all three.
  const [, , , ok] = await Promise.all([
    document.fonts.load(`900 100px ${display}`, '0123').catch(() => null),
    document.fonts.load(`600 40px ${body}`).catch(() => null),
    document.fonts.load(`700 40px ${body}`).catch(() => null),
    crest.decode().then(() => true, () => false),
  ])
  return { display, body, crest: ok ? crest : null }
}

// Google serves any size from the same address; ask for one that suits the
// card. Going through the Hub's own image route keeps the canvas exportable.
function photoSrc(url: string): string {
  return `/_next/image?url=${encodeURIComponent(url.replace(/=s\d+(-c)?$/, '=s640-c'))}&w=640&q=85`
}

/** A square crop, a little above centre so a portrait keeps the face. */
async function loadSquare(src: string): Promise<HTMLCanvasElement> {
  const img = new Image()
  img.src = src
  await img.decode()
  const side = Math.min(img.naturalWidth, img.naturalHeight), px = Math.min(side, 800)
  const c = document.createElement('canvas')
  c.width = c.height = px
  const ctx = c.getContext('2d')
  if (!ctx || !px) throw new Error('empty image')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) * 0.3, side, side, 0, 0, px, px)
  return c
}

// Google gives people without a picture a letter on a plain colour. The crest
// looks better than that, so treat a picture that is nearly all one colour as none.
function isPlaceholder(c: HTMLCanvasElement): boolean {
  const px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  let same = 0, n = 0
  for (let i = 0; i < px.length; i += 4 * 37, n++) {
    if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) < 24) same++
  }
  return same / n > 0.9   // letters measure 0.95 and up, real pictures 0.8 and down
}

const fileName = (year: PlayerYear, card: YearCard, ext: string) =>
  `${year.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'player'}-2026-${card.kind}.${ext}`

function toPicture(year: PlayerYear, card: YearCard, assets: CardAssets): Promise<File | null> {
  const c = document.createElement('canvas')
  c.width = CARD_W
  c.height = CARD_H
  const ctx = c.getContext('2d')
  if (!ctx) return Promise.resolve(null)
  drawYearCard(ctx, year, card, assets)
  return new Promise(done => c.toBlob(b => done(b && new File([b], fileName(year, card, 'png'), { type: 'image/png' })), 'image/png'))
}

function save(file: File) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

interface Made { card: number; format: Format; file: File }

// A change of `take` plays the card again from the start.
function CardCanvas({ year, card, assets, on, take }: { year: PlayerYear; card: YearCard; assets: CardAssets | null; on: boolean; take: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx || !assets) return
    if (!on || prefersReducedMotion()) { drawYearCard(ctx, year, card, assets, on ? undefined : 0); return }
    let raf = 0, start = 0
    const step = (t: number) => {
      start ||= t
      const ms = t - start
      drawYearCard(ctx, year, card, assets, ms)
      if (ms < SETTLED_MS) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [year, card, assets, on, take])
  return <canvas ref={ref} width={CARD_W} height={CARD_H} className={s.card} role="img" aria-label={cardText(card)} style={{ background: TONES[card.kind].bg }} />
}

export function PlayerYearDeck({ year, playerId, photoUrl, isOwn }: { year: PlayerYear; playerId: string; photoUrl: string | null; isOwn: boolean }) {
  const last = year.cards.length - 1
  const { deck, cur, go } = useCardDeck(last)
  const [assets, setAssets] = useState<CardAssets | null>(null)
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null)
  const [photoFailed, setPhotoFailed] = useState(false)
  const picked = useRef(false)
  // Only the title card has the photo, so a late photo redraws that card alone.
  const titleAssets = useMemo(() => assets && { ...assets, photo }, [assets, photo])
  const cardAssets = cur === last ? titleAssets : assets
  const [canShare, setCanShare] = useState(false)
  const [format, setFormat] = useState<Format>('picture')
  const [videoOk, setVideoOk] = useState(false)
  const [made, setMade] = useState<Made | null>(null)
  const [failed, setFailed] = useState(false)
  const videos = useRef(new Map<YearCard, { assets: CardAssets; file: File }>())
  const confetti = useRef<HTMLCanvasElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const [sound, setSound] = useState(false)
  const soundOn = useRef(false)
  const [take, setTake] = useState(0)
  const ready = made?.card === cur && made.format === format ? made.file : null

  useEffect(() => {
    loadAssets().then(setAssets)
    try {
      setCanShare(!!navigator.canShare?.({ files: [new File([''], 'x.png', { type: 'image/png' })] }))
    } catch { /* no file sharing here: Save stays */ }
    canMakeVideo().then(ok => {
      setVideoOk(ok)
      if (ok && !prefersReducedMotion()) setFormat('video')
    })
  }, [])

  useEffect(() => {
    if (!photoUrl) return
    // No photo is fine: the title card keeps the crest.
    loadSquare(photoSrc(photoUrl)).then(c => { if (!picked.current && !isPlaceholder(c)) setPhoto(c) }, () => {})
  }, [photoUrl])

  // The player's own pick is drawn on this device and never uploaded.
  async function pickPhoto(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const url = URL.createObjectURL(f)
    try {
      const c = await loadSquare(url)
      picked.current = true
      setPhoto(c)
      setPhotoFailed(false)
    } catch {
      setPhotoFailed(true)
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  // The file is made when its card settles, not on the tap: iPhones refuse to
  // open the share sheet if the tap has to wait for work first. A video waits
  // for the entrance to finish, so encoding can't make it stutter; only the swords' second glint may share
  // the time, because waiting for that too would hold Share back by 3 seconds.
  useEffect(() => {
    if (!cardAssets) return
    const card = year.cards[cur], stop = new AbortController()
    setFailed(false)
    const done = (file: File) => { if (!stop.signal.aborted) setMade({ card: cur, format, file }) }
    const kept = videos.current.get(card)
    if (format === 'video' && kept?.assets === cardAssets) { done(kept.file); return }
    const t = setTimeout(async () => {
      try {
        if (format === 'picture') {
          const file = await toPicture(year, card, cardAssets)
          if (!file) throw new Error('no picture')
          return done(file)
        }
        const blob = await Promise.race([
          makeCardVideo(year, card, cardAssets, stop.signal),
          new Promise<never>((_, no) => setTimeout(() => no(new Error('encoder stalled')), VIDEO_LIMIT_MS)),
        ])
        if (!blob) return
        const file = new File([blob], fileName(year, card, 'mp4'), { type: 'video/mp4' })
        videos.current.set(card, { assets: cardAssets, file })
        done(file)
      } catch (err) {
        console.error('[player-year] could not make the', format, err)
        if (stop.signal.aborted) return
        // A phone that says it can encode and then can't: use pictures from here on.
        if (format === 'video') { setVideoOk(false); setFormat('picture') }
        else setFailed(true)
      }
    }, format === 'video' ? ENTER_MS + 200 : 250)
    return () => { stop.abort(); clearTimeout(t) }
  }, [cardAssets, cur, year, format])

  // The theme, in time with the card. Browsers allow sound only after a tap, and
  // an iPhone only if that tap itself calls play(), so the button starts it.
  function playTheme() {
    const a = audio.current
    if (!a) return
    a.currentTime = 0
    a.play().catch(err => {
      // Swiping on interrupts a start; anything else means no sound here.
      if (err?.name !== 'AbortError') { soundOn.current = false; setSound(false) }
    })
  }

  function toggleSound() {
    soundOn.current = !soundOn.current
    setSound(soundOn.current)
    if (!soundOn.current) { audio.current?.pause(); return }
    playTheme()
    setTake(n => n + 1)
  }

  // Each card starts the theme again with its own animation, so they stay together.
  useEffect(() => { if (soundOn.current) playTheme() }, [cur])

  useEffect(() => {
    const a = audio.current
    const onHide = () => { if (document.hidden) a?.pause() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); a?.pause() }
  }, [])

  // Confetti for the title card, the last one.
  useEffect(() => {
    if (!assets || cur !== last) return
    let stop = () => {}
    const t = setTimeout(() => { if (confetti.current) stop = throwConfetti(confetti.current) }, CONFETTI_DELAY_MS)
    return () => { clearTimeout(t); stop() }
  }, [assets, cur, last, take])

  async function share() {
    if (!ready) return
    audio.current?.pause()   // the share sheet may play the video itself
    try {
      await navigator.share({ files: [ready] })
    } catch (err: any) {
      // Closing the share sheet is not a failure; anything else falls back to a download.
      if (err?.name !== 'AbortError') save(ready)
    }
  }

  return (
    <main className={`${deckStyles.root} ${s.root} ${rajdhani.className}`} aria-label={`${year.name}, 2026`}>
      <div className={deckStyles.bars} aria-hidden="true">
        {year.cards.map((c, i) => <i key={c.kind} className={i <= cur ? deckStyles.done : undefined} />)}
      </div>
      <div className={deckStyles.exit}><BackButton fallbackHref={`/players/${playerId}/stats`} fallbackLabel="Stats" /></div>

      <div ref={deck} className={deckStyles.deck}>
        {year.cards.map((c, i) => (
          <section key={c.kind} className={s.slide}>
            <CardCanvas year={year} card={c} assets={i === last ? titleAssets : assets} on={i === cur} take={i === cur ? take : 0} />
          </section>
        ))}
      </div>
      <audio ref={audio} src={SOUND} preload="auto" />
      <div className={s.tools}>
        <button type="button" className={s.sound} aria-pressed={sound} aria-label="Sound" onClick={toggleSound}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" fill="currentColor" />
            {sound ? <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.3 6.2a8.5 8.5 0 0 1 0 11.6" /> : <path d="m16 9.5 5 5m0-5-5 5" />}
          </svg>
          {!(isOwn && cur === last) && <span>Sound</span>}
        </button>
        {isOwn && cur === last && (
          <label className={s.photo}>
            {photoFailed ? 'Try again' : photo ? 'New photo' : 'Add photo'}
            <input type="file" accept="image/*" className="sr-only" onChange={pickPhoto} />
          </label>
        )}
        {videoOk && (
          <div className={s.format} role="group" aria-label="Share as">
            {(['video', 'picture'] as const).map(f => (
              <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)}>{f === 'video' ? 'Video' : 'Picture'}</button>
            ))}
          </div>
        )}
      </div>
      <canvas ref={confetti} className={deckStyles.confetti} aria-hidden="true" />

      <nav className={deckStyles.nav} aria-label="Cards">
        <button type="button" className={s.step} disabled={cur === 0} onClick={() => go(cur - 1)}>Back</button>
        {failed
          ? <span role="alert">Picture failed. Swipe away and back.</span>
          : <>
              {canShare && <button type="button" className={s.share} disabled={!ready} onClick={share}>{ready ? 'Share' : 'Preparing…'}</button>}
              <button type="button" className={canShare ? undefined : s.share} disabled={!ready} onClick={() => ready && save(ready)}>{canShare ? 'Save' : ready ? `Save ${format}` : 'Preparing…'}</button>
            </>}
        {cur === last
          ? <button type="button" className={s.step} onClick={() => go(0)}>Replay</button>
          : <button type="button" className={s.step} onClick={() => go(cur + 1)}>Next</button>}
      </nav>
    </main>
  )
}
