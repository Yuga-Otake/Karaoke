// Earphone mode: hear your own voice (with optional echo) and the guide while singing.
// Settings apply live to every open microphone session.

export type Echo = 'none' | 'room' | 'hall'

export interface MonitorSettings {
  earphones: boolean   // shared with the routine / song practice defaults
  voice: number        // 0–1.5  own-voice level in the earphones
  echo: Echo
  guide: number        // 0–1.5  guide melody level
}

const EAR_KEY = 'vtEarphones'
const MON_KEY = 'vtMonitor'
const DEFAULTS: MonitorSettings = { earphones: false, voice: 0.8, echo: 'room', guide: 1 }

export function loadMonitor(): MonitorSettings {
  const s = { ...DEFAULTS }
  try {
    s.earphones = localStorage.getItem(EAR_KEY) === '1'
    const m = JSON.parse(localStorage.getItem(MON_KEY) ?? 'null')
    if (m) {
      if (typeof m.voice === 'number') s.voice = m.voice
      if (m.echo === 'none' || m.echo === 'room' || m.echo === 'hall') s.echo = m.echo
      if (typeof m.guide === 'number') s.guide = m.guide
    }
  } catch { /* ignore */ }
  return s
}

let current = loadMonitor()
const listeners = new Set<(s: MonitorSettings) => void>()

export function saveMonitor(patch: Partial<MonitorSettings>) {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(EAR_KEY, current.earphones ? '1' : '0')
    localStorage.setItem(MON_KEY, JSON.stringify({ voice: current.voice, echo: current.echo, guide: current.guide }))
  } catch { /* ignore */ }
  active.forEach(apply)
  listeners.forEach(l => l(current))
}

export function onMonitorChange(l: (s: MonitorSettings) => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** Multiplier for guide-melody volume. */
export function guideLevel(): number {
  return current.guide
}

// ─── Live monitoring chain ───────────────────────────────────────────────────

interface Chain { ctx: AudioContext; dry: GainNode; wet: GainNode }
const active = new Set<Chain>()

const ECHO: Record<Echo, { wet: number; decay: number }> = {
  none: { wet: 0, decay: 0.5 },
  room: { wet: 0.35, decay: 1.2 },
  hall: { wet: 0.6, decay: 2.6 },
}

function impulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3)
  }
  return buf
}

function apply(ch: Chain) {
  const on = current.earphones
  const t = ch.ctx.currentTime
  ch.dry.gain.setTargetAtTime(on ? current.voice : 0, t, 0.03)
  ch.wet.gain.setTargetAtTime(on ? current.voice * ECHO[current.echo].wet : 0, t, 0.03)
}

/** Route the microphone to the output (silent unless earphone mode is on). */
export function attachMonitor(ctx: AudioContext, source: MediaStreamAudioSourceNode): () => void {
  const dry = ctx.createGain()
  const wet = ctx.createGain()
  const verb = ctx.createConvolver()
  verb.buffer = impulse(ctx, 2.6)
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -6
  limiter.ratio.value = 12
  dry.gain.value = 0
  wet.gain.value = 0
  // Mics often arrive as "stereo" with the voice only in the left channel.
  // Take that channel as mono; mono is played equally in both ears.
  const mono = ctx.createGain()
  mono.channelCount = 1
  mono.channelCountMode = 'explicit'
  mono.channelInterpretation = 'discrete'
  source.connect(mono)
  mono.connect(dry).connect(limiter)
  mono.connect(verb).connect(wet).connect(limiter)
  limiter.connect(ctx.destination)
  const ch: Chain = { ctx, dry, wet }
  active.add(ch)
  apply(ch)
  return () => { active.delete(ch); try { limiter.disconnect() } catch { /* ignore */ } }
}
