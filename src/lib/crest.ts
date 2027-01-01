// The Spartans crest with light running along both swords, drawn on a canvas.
// Used by both 2026 decks, and by the pictures and videos players share.

export const CREST_SRC = '/icons/icon-512.png'   // the sword outline below is traced on it
export const CREST_SETTLED_MS = 7000             // the swords have stopped glinting
export const CREST_LOOP_MS = 2600                // one glint and a pause, for a crest that keeps going

const clamp = (v: number) => Math.max(0, Math.min(1, v))

// The left blade on the 512 px crest, tip first. The right one mirrors it.
const BLADE = [[3, 108], [50, 140], [100, 163], [142, 165], [125, 200], [112, 240], [60, 200], [22, 150]]
const REST_MS = 6550
const GLINTS = [900, 3000, 5500], SWEEP_MS = 550, STAR_MS = 600

/** Where the light is: `at` runs hilt (0) to tip (1). It settles into a still gleam for the picture. */
function glint(ms: number): { at: number; light: number; star: number } {
  for (const start of GLINTS) {
    const u = ms - start
    if (u < 0 || u > SWEEP_MS - 100 + STAR_MS) continue
    return { at: u / SWEEP_MS, light: u < SWEEP_MS ? 1 : 0, star: Math.sin(Math.PI * clamp((u - SWEEP_MS + 100) / STAR_MS)) }
  }
  const rest = ms === Infinity ? 1 : clamp((ms - REST_MS) / (CREST_SETTLED_MS - REST_MS))
  return { at: 0.5, light: rest * 0.7, star: rest * 0.75 }
}

/** `ms` is the time since it appeared; Infinity is the finished crest, 0 is without any light. */
export function drawCrest(ctx: CanvasRenderingContext2D, crest: CanvasImageSource, cx: number, cy: number, size: number, ms: number) {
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
