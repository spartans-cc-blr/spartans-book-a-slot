// Turns one card into a short MP4 of its own animation, in the browser.
// Nothing is uploaded. H.264 in MP4 is the format Instagram and WhatsApp take;
// a phone that can't encode it gets the picture instead.
// See .claude/rules/features/player-year-in-review.md §4.

import { createConfetti } from '@/lib/confetti'
import type { PlayerYear, YearCard } from '@/lib/playerYearCore'
import { CARD_H, CARD_W, SETTLED_MS, drawYearCard, type CardAssets } from '@/lib/playerYearDraw'

export const CONFETTI_DELAY_MS = 700
const FPS = 30, SECONDS = 8           // as long as the sound
export const SOUND = '/sounds/player-card.m4a'   // made by scripts/card-sound/make.py
const W = 720, H = 1280, BITRATE = 4_000_000

// Loaded on demand: only this page needs the MP4 writer.
const lib = () => import('mediabunny')

export async function canMakeVideo(): Promise<boolean> {
  try {
    if (typeof VideoEncoder === 'undefined') return false
    return await (await lib()).canEncodeVideo('avc', { width: W, height: H, bitrate: BITRATE })
  } catch { return false }
}

// The sound is already AAC, so its packets are copied in as they are: iPhones
// before iOS 26 can't encode audio. Without it the video is simply silent.
let sound: Promise<ArrayBuffer | null> | null = null
function loadSound() {
  sound ??= fetch(SOUND).then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
    .then(b => { if (!b) sound = null; return b })
  return sound
}

/** Resolves to null if `signal` aborts. Throws if the encoder gives up. */
export async function makeCardVideo(year: PlayerYear, card: YearCard, assets: CardAssets, signal: AbortSignal): Promise<Blob | null> {
  const { ALL_FORMATS, BufferSource, BufferTarget, CanvasSource, EncodedAudioPacketSource, EncodedPacketSink, Input, Mp4OutputFormat, Output } = await lib()
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('no canvas')

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE, keyFrameInterval: 1 })
  output.addVideoTrack(source, { frameRate: FPS })
  const aac = await loadSound()
  const track = aac && await new Input({ formats: ALL_FORMATS, source: new BufferSource(aac) }).getPrimaryAudioTrack()
  const audio = track ? new EncodedAudioPacketSource('aac') : null
  if (audio) output.addAudioTrack(audio)
  // Sized in phone pixels, so the pieces look as big as they do on screen.
  const phoneW = 390, confetti = card.kind === 'title' ? createConfetti(phoneW, (phoneW * H) / W) : null

  try {
    await output.start()
    if (track && audio) {
      const decoderConfig = (await track.getDecoderConfig()) ?? undefined
      for await (const packet of new EncodedPacketSink(track).packets()) await audio.add(packet, { decoderConfig })
      audio.close()
    }
    for (let i = 0; i < FPS * SECONDS; i++) {
      if (signal.aborted) { await output.cancel(); return null }
      const ms = (i * 1000) / FPS
      const falling = !!confetti && ms >= CONFETTI_DELAY_MS && !confetti.done()
      // Once everything has settled (the confetti too) the canvas already holds the finished card.
      if (ms < SETTLED_MS + 1000 / FPS) {
        ctx.setTransform(W / CARD_W, 0, 0, H / CARD_H, 0, 0)
        drawYearCard(ctx, year, card, assets, ms)
      }
      if (falling) {
        ctx.setTransform(W / phoneW, 0, 0, W / phoneW, 0, 0)
        confetti.step(); confetti.step()   // it moves at 60 steps a second
        confetti.draw(ctx)
      }
      await source.add(i / FPS, 1 / FPS)
      if (i % 5 === 4) await new Promise(r => setTimeout(r))   // keep swipes smooth
    }
    await output.finalize()
  } catch (err) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {})
    throw err
  }
  const { buffer } = output.target
  if (!buffer) throw new Error('empty video')
  return new Blob([buffer], { type: 'video/mp4' })
}
