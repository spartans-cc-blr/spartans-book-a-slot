#!/usr/bin/env python3
"""Makes public/sounds/player-card.m4a, the 8-second theme on players' shared 2026 videos.

Everything is synthesised here, so the music is the club's own: no samples, no
recordings. The shouted "Spartans" layers the free CMU Flite voices into a crowd. Put
a real recording in `shout.wav` beside this file and it is used instead.

Needs: numpy, scipy, flite, sox, ffmpeg.  Run: python3 scripts/card-sound/make.py [out.m4a]

The hits are timed to the card: everything has landed at 2 s, and the swords
glint at 0.9, 3.0 and 5.5 s (GLINTS in src/lib/crest.ts).
"""
import subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR, LENGTH = 44100, 8.0
HERE = Path(__file__).resolve().parent
rng = np.random.default_rng(2026)
N = int(SR * LENGTH)
dry, wet = np.zeros((N, 2)), np.zeros((N, 2))   # wet goes through the hall


def t_(d): return np.arange(int(SR * d)) / SR


def filt(x, kind, hz, order=2): return sosfilt(butter(order, hz, kind, fs=SR, output='sos'), x, axis=0)


def put(x, at, gain=1.0, pan=0.0, hall=0.25):
    if x.ndim == 1:
        x = np.stack([x * np.sqrt((1 - pan) / 2), x * np.sqrt((1 + pan) / 2)], 1) * 1.2
    i = int(at * SR)
    x = x[:max(0, N - i)] * gain
    dry[i:i + len(x)] += x
    wet[i:i + len(x)] += x * hall


def note(n): return 440 * 2 ** ((n - 69) / 12)


def saw(f, d, detune=(0,), vib=0.0):
    t = t_(d)
    out = sum(2 * (((f * 2 ** (c / 1200) * t + vib * np.sin(2 * np.pi * 5.2 * t) + rng.random()) % 1) - .5) for c in detune)
    return out / len(detune)


def drum(f=62, d=0.7, snap=0.5):
    t = t_(d)
    body = np.sin(2 * np.pi * (f * t + f * 1.6 * 0.045 * (1 - np.exp(-t / 0.045)))) * np.exp(-t / (d * .3))
    skin = filt(rng.standard_normal(len(t)), 'bandpass', [180, 2400]) * np.exp(-t / 0.028)
    return np.tanh(1.7 * body + snap * skin)


def snare(d=0.16):
    t = t_(d)
    return filt(rng.standard_normal(len(t)), 'bandpass', [900, 7500]) * np.exp(-t / .045) + .5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t / .03)


def sword(d=1.5):
    """A blade drawn: a scrape that rises, then steel ringing."""
    t = t_(d)
    ring = sum(np.sin(2 * np.pi * f * (1 + 0.0006 * np.sin(2 * np.pi * 4 * t)) * t + k) * np.exp(-t / dec)
               for k, (f, dec) in enumerate([(2637, .5), (3951, .42), (5234, .34), (6853, .26), (8420, .2), (10130, .14)]))
    ring *= np.clip((t - .16) / .05, 0, 1)
    s = rng.standard_normal(len(t))
    u = np.clip(t / .3, 0, 1)
    scrape = (filt(s, 'bandpass', [2500, 5000]) * (1 - u) + filt(s, 'bandpass', [5000, 12000]) * u) * np.sin(np.pi * u) ** 1.5
    return ring * .13 + scrape * .5


def strings(n, d=0.23, bright=1800):
    t = t_(d)
    x = filt(saw(note(n), d, (-9, 0, 8)), 'lowpass', bright)
    return x * np.minimum(t / .008, 1) * np.exp(-t / .13)


def brass(notes, d, bright=2200):
    t = t_(d)
    x = sum(saw(note(n), d, (-7, 0, 6), .002) for n in notes) / len(notes) ** .7
    open_ = np.clip(t / .09, 0, 1)
    x = filt(x, 'lowpass', 600) * (1 - open_) + filt(x, 'lowpass', bright) * open_
    return x * np.minimum(t / .03, 1) * np.minimum((d - t) / .18, 1)


def riser(d):
    t = t_(d); u = t / d
    s = rng.standard_normal(len(t))
    return (filt(s, 'bandpass', [400, 1500]) * (1 - u) + filt(s, 'bandpass', [2000, 9000]) * u) * u ** 2.4


def boom():
    t = t_(2.2)
    return np.tanh(2 * np.sin(2 * np.pi * (36 * t + 2.2 * (1 - np.exp(-t / .07)))) * np.exp(-t / .6))


def read_wav(p):
    sr, x = wavfile.read(p)
    x = x.astype(float) / np.iinfo(x.dtype).max if x.dtype.kind == 'i' else x.astype(float)
    return (x.mean(1) if x.ndim > 1 else x), sr


def trim(x):
    loud = np.flatnonzero(np.abs(x) > .03 * np.abs(x).max())
    return x[loud[0]:loud[-1]]


def crowd():
    """Many voices shouting the name together."""
    own = HERE / 'shout.wav'
    out = np.zeros((int(SR * 1.5), 2))
    with tempfile.TemporaryDirectory() as tmp:
        if own.exists():
            f = f'{tmp}/own.wav'
            subprocess.run(['sox', str(own), '-r', str(SR), '-b', '16', '-c', '1', f], check=True)
            x = trim(read_wav(f)[0])[:len(out)]
            return np.stack([x, x], 1) / np.abs(x).max()
        for k in range(26):
            voice = ['rms', 'awb', 'rms', 'kal16'][k % 4]
            raw, f = f'{tmp}/r.wav', f'{tmp}/v.wav'
            subprocess.run(['flite', '-voice', voice, '--setf', f'duration_stretch={rng.uniform(1.05, 1.2):.2f}',
                            '--setf', 'int_f0_target_stddev=45', '-t', 'Spartans!', '-o', raw], check=True)
            subprocess.run(['sox', raw, '-r', str(SR), f, 'pitch', f'{rng.uniform(-260, 330):.0f}'], check=True, stderr=subprocess.DEVNULL)
            x = trim(read_wav(f)[0])
            x = np.tanh(3.2 * x / np.abs(x).max())                      # a shout, not a reading voice
            x = x + .8 * filt(x, 'bandpass', [1000, 3600])
            x *= np.minimum(np.arange(len(x)) / 200, 1)
            i, pan = int(SR * abs(rng.normal(0, .011))), rng.uniform(-.85, .85)
            x = x[:len(out) - i]
            out[i:i + len(x)] += np.stack([x * np.sqrt((1 - pan) / 2), x * np.sqrt((1 + pan) / 2)], 1)
    return filt(out, 'highpass', 130) / np.abs(out).max()


def shout(at, gain, echoes):
    put(VOICE, at, gain, hall=.35)
    for k in range(1, echoes + 1):        # thrown left and right, further away each time
        far = filt(VOICE, 'bandpass', [350, 3400 / k ** .5])
        side = np.array([1.25, .35]) if k % 2 else np.array([.35, 1.25])
        put(far * side, at + k * .5, gain * .5 ** k, hall=.7)


VOICE = crowd()
BEAT = .5                                   # 120 beats a minute
ROOTS = [38, 38, 34, 36]                    # D, D, B flat, C: one a second

# 0 to 2 s: far-off drums over a low drone, closing in.
t = t_(2.1)
put(filt(saw(note(26), 2.1, (-6, 0, 7)) + .6 * saw(note(38), 2.1, (-8, 8)), 'lowpass', 420) * np.linspace(.15, 1, len(t)) * np.minimum((2.1 - t) / .1, 1), 0, .34)
for at, g in [(0, .4), (.25, .22), (.5, .45), (1, .55), (1.25, .32), (1.5, .65), (1.625, .4), (1.75, .7), (1.875, .8)]:
    put(drum(58, .6, .25 + g / 2), at, g * .75, rng.uniform(-.3, .3), .45)
for k in range(8): put(strings(50, bright=500 + 130 * k), k * .25, .10 + .025 * k, -.3)
put(riser(1.0), 1.0, .20)

# 2 to 6 s: the march, and from 4 s everything.
for k in range(32):
    at, full = 2 + k * .125, k >= 16
    root = ROOTS[(k // 8) % 4]
    step = [12, 12, 19, 12, 24, 12, 19, 22 if root != 34 else 19][k % 8]
    if full or k % 2 == 0: put(strings(root + step, bright=1700 + 60 * k), at, .30 if full else .26, -.35 if k % 2 else .35)
    if k % 4 == 0: put(drum(56, .7, .7), at, .85 if full else .7, 0, .3)
    if k % 8 in (3, 6, 7): put(drum(88, .4, .8), at, .55, .5 if k % 2 else -.5, .35)
    if full and k % 8 == 4: put(snare(), at, .42, hall=.5)
    if full and k % 2 == 0: put(filt(rng.standard_normal(1800), 'highpass', 7000) * np.exp(-np.arange(1800) / 500), at, .10, .3)
for k in range(4):
    root = ROOTS[k]
    put(filt(saw(note(root - 12), 1, (-5, 5)), 'lowpass', 300) * np.minimum((1 - t_(1)) / .05, 1), 2 + k, .42)
    if k >= 2: put(brass([root + 12, root + 19, root + 24, root + (28 if k == 2 else 27)], .98), 2 + k, .36, hall=.45)
for k in range(16): put(snare(.1), 5 + k / 16, .08 + .022 * k, hall=.3)   # the roll into the last hit
put(riser(1.4), 4.6, .30)

# 6 s: the last hit rings out.
put(brass([38, 50, 57, 62, 66, 69], 1.75, 2400), 6, .42, hall=.6)
for at, g in [(2, .7), (4, .8), (6, 1.0)]: put(boom(), at, g * .75, hall=.2); put(drum(50, .9, 1), at, g, hall=.5)
t = t_(1.9)
for at, g in [(2, .16), (4, .2), (6, .3)]: put(filt(rng.standard_normal(len(t)), 'highpass', 4500) * np.exp(-t / .5), at, g, hall=.4)

for at, g in [(.9, .5), (3.0, .5), (5.5, .6)]: put(sword(), at, g, hall=.6)

band = (dry.copy(), wet.copy())
dry[:] = 0; wet[:] = 0
SHOUTS = [(2.12, .9, 3), (6.15, 1.0, 3)]   # just after the first and last big hits, so the hit doesn't cover the S
for at, g, echoes in SHOUTS: shout(at, g, echoes)


def hall(x):
    n = int(SR * 1.9)
    ir = rng.standard_normal((n, 2)) * np.exp(-np.arange(n) / (SR * .38))[:, None]
    ir = filt(filt(ir, 'lowpass', 5200), 'highpass', 180)
    ir /= np.sqrt((ir ** 2).sum(0))
    return np.stack([fftconvolve(x[:, c], ir[:, c])[:N] for c in (0, 1)], 1)


voice = dry + .8 * hall(wet)
# The drums and band fade well down under each shout, then swell back as it echoes.
room, word = np.ones(N), int(SR * .95)
for at, _, _ in SHOUTS:
    a, lead, tail = int(at * SR), int(SR * .06), int(SR * .45)
    room[a - lead:a + word + tail] = np.interp(np.arange(lead + word + tail), [0, lead, lead + word, lead + word + tail], [1, .2, .24, 1])
music = band[0] + .8 * hall(band[1])
music = np.tanh(1.05 * music / np.percentile(np.abs(music), 99.6)) * room[:, None]
mix = music + .95 * voice / np.abs(voice).max()
mix = filt(mix, 'highpass', 28)
mix = np.tanh(1.1 * mix)
mix *= np.minimum(np.arange(N) / (SR * .01), 1)[:, None] * np.clip((LENGTH - np.arange(N) / SR) / .5, 0, 1)[:, None]
mix *= .84 / np.abs(mix).max()

out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parents[1] / 'public/sounds/player-card.m4a'
out.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    w = f'{tmp}/mix.wav'
    wavfile.write(w, SR, (mix * 32767).astype(np.int16))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', w, '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', str(out)], check=True)
    if len(sys.argv) > 2:                    # also keep the shout alone, for checking
        wavfile.write(sys.argv[2], SR, (VOICE / np.abs(VOICE).max() * 30000).astype(np.int16))
