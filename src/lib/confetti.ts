// One burst of confetti from both lower corners: the movement and the drawing,
// without a clock, so the decks and the shared video can both run it.

const COLOURS = ['#fbbf24', '#ffffff', '#ef4444', '#60a5fa', '#34d399']
const STEPS = 190

export function createConfetti(w: number, h: number) {
  const bits = Array.from({ length: 130 }, (_, i) => ({
    x: i % 2 ? 0 : w, y: h * 0.75,
    vx: (i % 2 ? 1 : -1) * (2 + Math.random() * w / 75), vy: -(7 + Math.random() * h / 62),
    spin: Math.random() * 6, size: 6 + Math.random() * 7, colour: COLOURS[i % COLOURS.length],
  }))
  let steps = 0
  return {
    done: () => steps >= STEPS,
    step() {
      steps++
      for (const b of bits) { b.x += b.vx; b.y += b.vy; b.vy += 0.32; b.vx *= 0.985; b.spin += 0.14 }
    },
    draw(ctx: CanvasRenderingContext2D) {
      for (const b of bits) {
        ctx.save()
        ctx.translate(b.x, b.y)
        ctx.rotate(b.spin)
        ctx.scale(1, Math.cos(b.spin * 2))
        ctx.fillStyle = b.colour
        ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2)
        ctx.restore()
      }
    },
  }
}
