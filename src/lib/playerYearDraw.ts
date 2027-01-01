// Draws a player's 2026 card on a 1080 x 1920 canvas (an Instagram story). The
// deck on screen and the shared image are this same drawing, so what a player
// sees is exactly what they post. `ms` is the time since the card appeared;
// leave it out for the finished card. See .claude/rules/features/player-year-in-review.md.

import type { PlayerYear, Row, YearCard } from '@/lib/playerYearCore'

export const CARD_W = 1080
export const CARD_H = 1920
export const ENTER_MS = 1900       // everything has arrived
export const SETTLED_MS = 4500     // and the swords have stopped glinting

export interface CardAssets {
  display: string                  // Cinzel family name (next/font renames it)
  body: string                     // Rajdhani family name
  crest: CanvasImageSource | null  // icon-512.png: the sword outline below is traced on it
  photo?: CanvasImageSource | null  // square; takes the crest's place on the title card
}

const INK = '#1b1512', CREAM = '#f8f4ee', WOOD = '#e0b071'
export const TONES: Record<YearCard['kind'], { bg: string; accent: string }> = {
  season: { bg: '#8f1212', accent: '#fbbf24' },
  weeks:  { bg: '#1d4ed8', accent: '#fde047' },
  day:    { bg: '#a21caf', accent: '#fde047' },
  bat:    { bg: '#047857', accent: '#fde047' },
  bowl:   { bg: '#b91c1c', accent: '#fbbf24' },
  field:  { bg: '#0f766e', accent: '#fbbf24' },
  mates:  { bg: '#6d28d9', accent: '#7dd3fc' },
  title:  { bg: '#8f1212', accent: '#fbbf24' },
}

const L = 90, R = CARD_W - 90, W = R - L        // side margins
// Instagram covers roughly the top 250 and bottom 250 pixels of a story.
const NAME_Y = 300, ART_TOP = 800, ROWS_BOTTOM = 1600, FOOT_Y = 1690

const clamp = (n: number) => Math.max(0, Math.min(1, n))
const ease = (n: number) => 1 - (1 - clamp(n)) ** 3
/** Progress of item i of n, so a group arrives one after another. */
const stagger = (p: number, i: number, n: number) => ease((clamp((p - 0.15) / 0.75) * (1 + 0.35) - (i / Math.max(1, n))) / 0.35)

type Ctx = CanvasRenderingContext2D

function fitFont(ctx: Ctx, text: string, weight: number, size: number, family: string, max: number): number {
  let s = size
  ctx.font = `${weight} ${s}px ${family}`
  const w = ctx.measureText(text).width
  if (w > max) { s = Math.floor(s * max / w); ctx.font = `${weight} ${s}px ${family}` }
  return s
}

function ellipsis(ctx: Ctx, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const q = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + q, y)
  ctx.arcTo(x + w, y, x + w, y + h, q)
  ctx.arcTo(x + w, y + h, x, y + h, q)
  ctx.arcTo(x, y + h, x, y, q)
  ctx.arcTo(x, y, x + w, y, q)
  ctx.closePath()
}

function ball(ctx: Ctx, x: number, y: number, r: number, fill: string, seam: string) {
  if (r <= 0) return
  ctx.fillStyle = fill
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill()
  if (r < 9) return
  // A cricket seam: one band across the middle, stitched down both sides.
  ctx.save()
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip()
  ctx.translate(x, y)
  ctx.rotate(0.5)
  ctx.strokeStyle = seam
  ctx.lineWidth = Math.max(1, r * 0.06)
  ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke()
  ctx.lineWidth = r * 0.13
  ctx.setLineDash([Math.max(1, r * 0.06), Math.max(1.5, r * 0.1)])
  for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(side * r * 0.15, -r); ctx.lineTo(side * r * 0.15, r); ctx.stroke() }
  ctx.restore()
}

/** Rows and columns that give n round items the most room in a box. */
function packing(n: number, w: number, h: number, maxCell: number) {
  let best = { cols: 1, rows: n, cell: 0 }
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols), cell = Math.min(w / cols, h / rows, maxCell)
    if (cell > best.cell + 0.01) best = { cols, rows, cell }
  }
  return best
}

function rays(ctx: Ctx, cx: number, cy: number, p: number) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((1 - ease(p)) * -0.25)
  ctx.fillStyle = 'rgba(255,255,255,0.06)'
  for (let i = 0; i < 20; i++) {
    ctx.beginPath(); ctx.moveTo(0, 0)
    ctx.arc(0, 0, 2300, (i * 18 * Math.PI) / 180, ((i * 18 + 9) * Math.PI) / 180)
    ctx.closePath(); ctx.fill()
  }
  ctx.restore()
}

// ---- The crest, with light running along both swords. ----

// The left blade on the 512 px crest, tip first. The right one mirrors it.
const BLADE = [[3, 108], [50, 140], [100, 163], [142, 165], [125, 200], [112, 240], [60, 200], [22, 150]]
const GLINTS = [900, 3000], SWEEP_MS = 550, STAR_MS = 600

/** Where the light is: `at` runs hilt (0) to tip (1). It settles into a still gleam for the picture. */
function glint(ms: number): { at: number; light: number; star: number } {
  for (const start of GLINTS) {
    const u = ms - start
    if (u < 0 || u > SWEEP_MS - 100 + STAR_MS) continue
    return { at: u / SWEEP_MS, light: u < SWEEP_MS ? 1 : 0, star: Math.sin(Math.PI * clamp((u - SWEEP_MS + 100) / STAR_MS)) }
  }
  const rest = ms === Infinity ? 1 : clamp((ms - 4060) / (SETTLED_MS - 4060))
  return { at: 0.5, light: rest * 0.7, star: rest * 0.75 }
}

function drawCrest(ctx: Ctx, crest: CanvasImageSource, cx: number, cy: number, size: number, ms: number) {
  const { at, light, star } = glint(ms), alpha = ctx.globalAlpha
  ctx.save()
  ctx.translate(cx - size / 2, cy - size / 2)
  ctx.scale(size / 512, size / 512)
  ctx.drawImage(crest, 0, 0, 512, 512)
  for (const side of [1, -1]) {
    ctx.save()
    if (side < 0) { ctx.translate(507, 0); ctx.scale(-1, 1) }
    if (light > 0) {
      ctx.save()
      ctx.beginPath()
      BLADE.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.closePath(); ctx.clip()
      const x = 165 - at * 190, y = 190 - at * 100            // travels along the blade
      const g = ctx.createLinearGradient(x - 34, y - 20, x + 34, y + 20)
      g.addColorStop(0, 'rgba(255,255,255,0)')
      g.addColorStop(0.5, 'rgba(255,255,255,0.95)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.globalAlpha = alpha * light
      ctx.fillStyle = g
      ctx.fillRect(-10, 90, 170, 170)
      ctx.restore()
    }
    if (star > 0) {
      ctx.globalAlpha = alpha * star
      ctx.translate(8, 112)
      const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 52)
      halo.addColorStop(0, 'rgba(255,244,200,0.75)')
      halo.addColorStop(1, 'rgba(255,244,200,0)')
      ctx.fillStyle = halo
      ctx.beginPath(); ctx.arc(0, 0, 52, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#fff'
      const long = 62 * (0.5 + star / 2), waist = 6
      ctx.beginPath()
      for (let i = 0; i < 8; i++) {
        const q = i % 2 ? waist : long, t = (i * Math.PI) / 4
        ctx.lineTo(Math.cos(t) * q, Math.sin(t) * q)
      }
      ctx.closePath(); ctx.fill()
    }
    ctx.restore()
  }
  ctx.restore()
}

function drawRows(ctx: Ctx, a: CardAssets, rows: Row[], accent: string, p: number, swatches?: (string | undefined)[]): number {
  const h = rows.length > 4 ? 68 : 76
  const top = ROWS_BOTTOM - rows.length * h
  rows.forEach(([label, value], i) => {
    const y = top + i * h, show = ease((p - 0.5 - i * 0.05) / 0.2)
    ctx.globalAlpha = show
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillRect(L, y, W * show, 2)
    let x = L
    if (swatches?.[i]) { ball(ctx, L + 18, y + h / 2 + 2, 18, swatches[i], INK); x += 54 }
    ctx.textAlign = 'left'
    ctx.fillStyle = CREAM
    ctx.font = `600 44px ${a.body}`
    const room = W - (x - L) - 24
    const labelW = Math.min(ctx.measureText(label).width, room * 0.72)
    ctx.fillText(ellipsis(ctx, label, labelW + 1), x, y + h / 2 + 16)
    ctx.textAlign = 'right'
    ctx.fillStyle = accent
    fitFont(ctx, value, 700, 48, a.body, room - labelW)
    ctx.fillText(value, R, y + h / 2 + 17)
    ctx.globalAlpha = 1
  })
  return top
}

// ---- One drawing per card, each made from the player's own numbers. ----

function artSeason(ctx: Ctx, c: Extract<YearCard, { kind: 'season' }>, top: number, h: number, accent: string, p: number) {
  const n = c.results.length
  const { cols, rows, cell } = packing(n, W, h, 300)
  const x0 = L + (W - cols * cell) / 2, y0 = top + (h - rows * cell) / 2
  c.results.forEach((won, i) => {
    const s = stagger(p, i, n)
    ball(ctx, x0 + (i % cols + 0.5) * cell, y0 + (Math.floor(i / cols) + 0.5) * cell - (1 - s) * 60, cell * 0.43 * s, won ? accent : CREAM, '#8f1212')
  })
}

function artWeeks(ctx: Ctx, a: CardAssets, c: Extract<YearCard, { kind: 'weeks' }>, top: number, h: number, accent: string, p: number) {
  const on = new Set(c.weeks), cols = 9, rows = 6           // 53 weeks
  const cell = Math.min(W / cols, h / rows), x0 = L
  const y0 = top + (h - rows * cell) / 2
  for (let i = 0; i < 53; i++) {
    const x = x0 + (i % cols) * (W / cols), y = y0 + Math.floor(i / cols) * cell
    const s = on.has(i) ? stagger(p, i, 53) : 0
    ctx.fillStyle = 'rgba(255,255,255,0.13)'
    roundRect(ctx, x + 5, y + 5, W / cols - 10, cell - 10, 12); ctx.fill()
    if (s > 0) {
      ctx.fillStyle = accent
      const w = (W / cols - 10) * s, hh = (cell - 10) * s
      roundRect(ctx, x + W / cols / 2 - w / 2, y + cell / 2 - hh / 2, w, hh, 12); ctx.fill()
    }
  }
  ctx.font = `700 34px ${a.body}`
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.textAlign = 'left'; ctx.fillText('Jan', L + 6, y0 - 14)
  ctx.textAlign = 'right'; ctx.fillText('Dec', R - 6, y0 + rows * cell + 36)
}

function artDay(ctx: Ctx, a: CardAssets, c: Extract<YearCard, { kind: 'day' }>, top: number, h: number, p: number) {
  const n = c.lines.length, boardH = Math.min(h - 70, 90 + n * 215), y0 = top + (h - boardH) / 2 - 10
  const s = ease((p - 0.1) / 0.35), y = y0 + (1 - s) * 90
  ctx.globalAlpha = s
  ctx.fillStyle = INK
  ctx.fillRect(L + 130, y + boardH - 10, 26, 90); ctx.fillRect(R - 156, y + boardH - 10, 26, 90)
  roundRect(ctx, L, y, W, boardH, 26); ctx.fill()
  const lineH = (boardH - 50) / n
  c.lines.forEach(([label, value], i) => {
    const t = ease((p - 0.35 - i * 0.12) / 0.25), cy = y + 25 + (i + 0.5) * lineH
    if (i) { ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(L + 40, cy - lineH / 2, W - 80, 2) }
    ctx.globalAlpha = s * t
    ctx.textAlign = 'left'
    ctx.fillStyle = '#fde047'
    const size = fitFont(ctx, value, 900, Math.min(190, lineH * 0.82), a.display, 430)
    ctx.fillText(value, L + 46, cy + size * 0.35)
    ctx.textAlign = 'right'
    ctx.fillStyle = CREAM
    fitFont(ctx, label, 600, 56, a.body, 360)
    ctx.fillText(label, R - 46, cy + 18)
    ctx.globalAlpha = s
  })
  ctx.globalAlpha = 1
}

function artBat(ctx: Ctx, a: CardAssets, c: Extract<YearCard, { kind: 'bat' }>, top: number, h: number, accent: string, p: number) {
  // One bat per innings, as tall as the score.
  const n = c.innings.length, max = Math.max(...c.innings.map(i => i.runs), 1)
  const slot = Math.min(W / n, 120), bw = Math.max(5, slot * 0.66), x0 = L + (W - slot * n) / 2
  const base = top + h, handle = Math.min(70, bw * 1.1), full = h - handle - 60
  const bestAt = c.innings.findIndex(i => i.runs === max)
  ctx.fillStyle = INK
  ctx.globalAlpha = 0.35; ctx.fillRect(0, base, CARD_W, 8); ctx.globalAlpha = 1
  c.innings.forEach((inn, i) => {
    const s = stagger(p, i, n), x = x0 + (i + 0.5) * slot
    const blade = Math.max(8, (inn.runs / max) * full) * s
    const best = i === bestAt
    ctx.fillStyle = INK
    roundRect(ctx, x - bw * 0.14, base - blade - handle * s, bw * 0.28, handle * s + 8, bw * 0.1); ctx.fill()
    ctx.fillStyle = best ? accent : WOOD
    roundRect(ctx, x - bw / 2, base - blade, bw, blade, Math.min(bw * 0.3, 20)); ctx.fill()
    if (best) {
      ctx.globalAlpha = ease((p - 0.7) / 0.2)
      ctx.fillStyle = accent
      ctx.font = `700 52px ${a.body}`
      ctx.textAlign = 'center'
      ctx.fillText(`${inn.runs}${inn.notOut ? '*' : ''}`, Math.max(L + 40, Math.min(R - 40, x)), base - blade - handle - 14)
      ctx.globalAlpha = 1
    }
  })
}

function artBowl(ctx: Ctx, c: Extract<YearCard, { kind: 'bowl' }>, top: number, h: number, accent: string, p: number) {
  // Every dot is a dot ball and every big gold ball is a wicket.
  const wr = c.wickets ? packing(c.wickets, W, h * (c.dots ? 0.42 : 1), 170) : { cols: 1, rows: 0, cell: 0 }
  const wh = wr.rows * wr.cell
  const dotTop = top + wh + (wh ? 26 : 0)
  for (let i = 0; i < c.wickets; i++) {
    const s = stagger(p, i, c.wickets)
    ball(ctx, L + (i % wr.cols + 0.5) * wr.cell, top + (Math.floor(i / wr.cols) + 0.5) * wr.cell - (1 - s) * 50, wr.cell * 0.44 * s, accent, '#8f1212')
  }
  if (!c.dots) return
  const d = packing(c.dots, W, top + h - dotTop, 130)
  const dx = Math.min(W / d.cols, d.cell * 1.2), x0 = L + (W - dx * d.cols) / 2
  const upTo = c.dots * clamp((p - 0.2) / 0.65)
  ctx.fillStyle = CREAM
  for (let i = 0; i < upTo; i++) {
    ctx.beginPath()
    ctx.arc(x0 + (i % d.cols + 0.5) * dx, dotTop + (Math.floor(i / d.cols) + 0.5) * d.cell, d.cell * 0.3, 0, Math.PI * 2)
    ctx.fill()
  }
}

const FIELD_COLOURS = { catches: '#fbbf24', runOuts: CREAM, stumpings: '#fda4af' }

function artField(ctx: Ctx, c: Extract<YearCard, { kind: 'field' }>, top: number, h: number, p: number) {
  // A pyramid of match balls, one per dismissal.
  const n = c.figure
  let rows = 1
  while ((rows * (rows + 1)) / 2 < n) rows++
  const step = Math.min(W / rows, h / (1 + (rows - 1) * 0.87), 260), r = step / 2
  const colours = [...Array(c.catches).fill(FIELD_COLOURS.catches), ...Array(c.runOuts).fill(FIELD_COLOURS.runOuts), ...Array(c.stumpings).fill(FIELD_COLOURS.stumpings)]
  const base = top + h
  ctx.globalAlpha = 0.35; ctx.fillStyle = INK; ctx.fillRect(0, base, CARD_W, 8); ctx.globalAlpha = 1
  let i = 0
  for (let row = 0; row < rows && i < n; row++) {
    const inRow = rows - row, x0 = CARD_W / 2 - (inRow * step) / 2
    for (let k = 0; k < inRow && i < n; k++, i++) {
      const s = stagger(p, i, n)
      if (s <= 0) continue
      ball(ctx, x0 + (k + 0.5) * step, base - r - row * step * 0.87 - (1 - s) * 260, r * 0.96, colours[i], '#8f1212')
    }
  }
}

function artMates(ctx: Ctx, a: CardAssets, name: string, c: Extract<YearCard, { kind: 'mates' }>, top: number, h: number, accent: string, p: number) {
  // You in the middle. Teammates you played with most are closest and largest.
  const cx = CARD_W / 2, cy = top + h / 2, n = c.together.length, max = Math.max(...c.together)
  const inner = 120, outerX = W / 2 - 24, outerY = h / 2 - 20
  c.together.forEach((t, i) => {
    const s = stagger(p, i, n), f = Math.sqrt((i + 0.6) / n), ang = i * 2.39996
    const rx = inner + (outerX - inner) * f, ry = inner + (outerY - inner) * f
    const x = cx + Math.cos(ang) * rx * s, y = cy + Math.sin(ang) * ry * s
    const r = Math.min(30, 11 + 20 * (t / max)) * (n < 20 ? 1.1 : 1)
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke()
    ctx.fillStyle = i < c.rows.length ? accent : CREAM
    ctx.beginPath(); ctx.arc(x, y, r * s, 0, Math.PI * 2); ctx.fill()
  })
  ctx.fillStyle = INK
  ctx.beginPath(); ctx.arc(cx, cy, 84, 0, Math.PI * 2); ctx.fill()
  const words = name.trim().split(/\s+/)
  ctx.fillStyle = accent
  ctx.textAlign = 'center'
  const initials = (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase()
  const size = fitFont(ctx, initials, 900, 76, a.display, 124)
  ctx.fillText(initials, cx, cy + size * 0.35)
}

// ---- The whole card ----

export function cardText(c: YearCard): string {
  const head = c.kind === 'title' ? `${c.title}. ${c.phrase}` : c.kind === 'day' ? `${c.phrase}: ${c.lines.map(([l, v]) => `${v} ${l}`).join(', ')}` : `${c.figure} ${c.phrase}`
  return [head, ...c.rows.map(([l, v]) => `${l}: ${v}`)].join('. ')
}

export function drawYearCard(ctx: Ctx, year: PlayerYear, c: YearCard, a: CardAssets, ms = Infinity) {
  const p = clamp(ms / ENTER_MS)
  const { bg, accent } = TONES[c.kind]
  ctx.save()
  ctx.textBaseline = 'alphabetic'
  ctx.globalAlpha = 1
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, CARD_W, CARD_H)
  const shift = c.kind === 'title' ? Math.max(0, 6 - c.rows.length) * 30 : 0
  rays(ctx, CARD_W / 2, c.kind === 'title' ? 580 + shift : 1040, p)

  // Name, with the crest on the right.
  const bigCrest = c.kind === 'title' && !a.photo
  ctx.textAlign = 'left'
  ctx.fillStyle = CREAM
  fitFont(ctx, year.name, 700, 62, a.body, W - (bigCrest ? 0 : 235))
  ctx.fillText(year.name, L, NAME_Y)
  if (a.crest && !bigCrest) drawCrest(ctx, a.crest, R - 97, NAME_Y, 220, ms)

  const rowsTop = drawRows(ctx, a, c.rows, accent, p,
    c.kind === 'field' ? c.rows.map(([l]) => (l === 'Catches' ? FIELD_COLOURS.catches : l === 'Run-outs' ? FIELD_COLOURS.runOuts : FIELD_COLOURS.stumpings))
      : c.kind === 'season' ? c.rows.map(([l]) => (l === 'Wins' ? accent : undefined)) : undefined)

  if (c.kind === 'title') {
    const s = ease(p / 0.4)
    if (a.photo) {
      const r = 220 * (0.7 + 0.3 * s), cx = CARD_W / 2, cy = 582 + shift
      ctx.globalAlpha = s
      ctx.fillStyle = accent
      ctx.beginPath(); ctx.arc(cx, cy, r + 14, 0, Math.PI * 2); ctx.fill()
      ctx.save()
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip()
      ctx.drawImage(a.photo, cx - r, cy - r, r * 2, r * 2)
      ctx.restore()
    } else if (a.crest) {
      const size = 480 * (0.7 + 0.3 * s)
      ctx.globalAlpha = s
      drawCrest(ctx, a.crest, CARD_W / 2, 600 + shift, size, ms)
    }
    ctx.globalAlpha = ease((p - 0.3) / 0.25)
    ctx.textAlign = 'center'
    ctx.fillStyle = accent
    fitFont(ctx, c.title, 900, 132, a.display, W)
    ctx.fillText(c.title, CARD_W / 2, 960 + shift)
    ctx.fillStyle = CREAM
    fitFont(ctx, c.phrase, 600, 58, a.body, W)
    ctx.fillText(c.phrase, CARD_W / 2, 1050 + shift)
    ctx.globalAlpha = 1
  } else {
    ctx.textAlign = 'left'
    let artTop = ART_TOP
    if (c.kind === 'day') {
      ctx.fillStyle = accent
      const size = fitFont(ctx, 'The day to', 900, 150, a.display, W)
      ctx.fillText('The day to', L, 530)
      ctx.fillText('remember', L, 530 + size)
      artTop = 745
    } else {
      const final = c.figure.toLocaleString('en-IN')
      const size = fitFont(ctx, final, 900, 330, a.display, W - 210)   // sized for the final figure, so it never jumps
      ctx.fillStyle = accent
      ctx.fillText(Math.round(c.figure * ease(p / 0.6)).toLocaleString('en-IN'), L - size * 0.03, 620)
      ctx.fillStyle = CREAM
      fitFont(ctx, c.phrase, 700, 72, a.body, W)
      ctx.fillText(c.phrase, L, 728)
    }
    const h = rowsTop - 60 - artTop
    if (c.kind === 'season') artSeason(ctx, c, artTop, h, accent, p)
    if (c.kind === 'weeks') artWeeks(ctx, a, c, artTop + 20, h - 40, accent, p)
    if (c.kind === 'day') artDay(ctx, a, c, artTop, h, p)
    if (c.kind === 'bat') artBat(ctx, a, c, artTop, h, accent, p)
    if (c.kind === 'bowl') artBowl(ctx, c, artTop, h, accent, p)
    if (c.kind === 'field') artField(ctx, c, artTop, h, p)
    if (c.kind === 'mates') artMates(ctx, a, year.name, c, artTop, h, accent, p)
  }

  ctx.textAlign = 'left'
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.font = `700 40px ${a.body}`
  ctx.fillText('Spartans Cricket Club', L, FOOT_Y)
  ctx.textAlign = 'right'
  ctx.fillText('2026', R, FOOT_Y)
  ctx.restore()
}
