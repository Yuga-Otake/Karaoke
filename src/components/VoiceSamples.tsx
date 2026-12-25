import { useEffect, useRef, useState } from 'react'
import type { LabLive } from './TimbreLab'
import type { VoiceProfile } from '../utils/timbre'
import type { MicRef } from './VoiceProfileSetup'
import { downsample, encodeWav } from '../utils/wav'

// Records a short labelled set of the singer's real voice, so the thresholds can be tuned on it.
// Everything stays on the device until the singer shares the file.

interface Item { id: string; title: string; how: string; sec: number }
const ITEMS: Item[] = [
  { id: 'vowels', title: '「アーイーウーエーオー」', how: '楽な高さで、ひと息でゆっくり', sec: 6 },
  { id: 'normal', title: '普段の「アー」', how: 'まっすぐ伸ばす', sec: 4 },
  { id: 'yawn', title: '「アー」→ あくびのど', how: '2秒ふつうに出してから、口の形はそのままで喉の奥を広げる', sec: 5 },
  { id: 'lips', title: '「アー」→ 唇だけ動かす', how: '2秒ふつうに出してから、喉はそのままで唇だけ少し丸める', sec: 5 },
  { id: 'larynx-up', title: '「アー」→ 喉仏を上げる', how: '2秒ふつうに出してから、口の形はそのままで、飲み込む直前のように軽く上げる（つらければ普通の声で）', sec: 5 },
  { id: 'ring', title: 'よく通る「アー」', how: '「ネイ」の感じで、キーンと響かせる', sec: 4 },
  { id: 'dark', title: '深く暖かい「アー」', how: '喉の奥を広げて、丸い声で', sec: 4 },
  { id: 'soft', title: '息まじりの「アー」', how: 'ため息のように柔らかく', sec: 4 },
  { id: 'core', title: '芯のある「アー」', how: '息をもらさず、まっすぐ。押しつけない', sec: 4 },
  { id: 'siren', title: '「アー」でサイレン', how: '低い音から高い音へ、ゆっくり上げる', sec: 6 },
]
const RATE = 24000, READY = 3
type Label = { id: string; start: number; end: number; frames: number[][] }

export function VoiceSamples({ live, running, onStart, mic, profile, onActive }: {
  live: LabLive | null; running: boolean; onStart: () => void; mic: MicRef; profile: VoiceProfile | null; onActive: (on: boolean) => void
}) {
  const [phase, setPhase] = useState<'idle' | 'ready' | 'rec' | 'done'>('idle')
  const [i, setI] = useState(0)
  const [left, setLeft] = useState(0)
  const [out, setOut] = useState<{ file: File; url: string } | null>(null)
  const [msg, setMsg] = useState('')
  const chunks = useRef<Float32Array[]>([])
  const rec = useRef(false)
  const labels = useRef<Label[]>([])
  const count = useRef(0)
  const busy = phase === 'ready' || phase === 'rec'

  useEffect(() => { onActive(busy) }, [busy])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (out) URL.revokeObjectURL(out.url) }, [out])

  // Capture raw samples (gap-free, uncompressed) for the whole session; only keep the takes.
  useEffect(() => {
    if (!busy || !running) return
    let node: ScriptProcessorNode | null = null, src: MediaStreamAudioSourceNode | null = null
    const attach = () => {
      const m = mic.current
      if (!m || node) return
      src = m.ctx.createMediaStreamSource(m.stream)
      node = m.ctx.createScriptProcessor(4096, 1, 1)
      node.onaudioprocess = e => {
        if (!rec.current) return
        const d = new Float32Array(e.inputBuffer.getChannelData(0))
        chunks.current.push(d); count.current += d.length
      }
      src.connect(node); node.connect(m.ctx.destination)      // silent output: needed for Safari to run it
    }
    const id = setInterval(attach, 100)
    return () => { clearInterval(id); rec.current = false; src?.disconnect(); node?.disconnect() }
  }, [busy, running])   // eslint-disable-line react-hooks/exhaustive-deps

  // countdown → take → next item
  useEffect(() => {
    if (!busy || !running) return
    const total = phase === 'ready' ? READY : ITEMS[i].sec
    const t0 = performance.now()
    setLeft(total)
    if (phase === 'rec') { labels.current.push({ id: ITEMS[i].id, start: count.current, end: 0, frames: [] }); rec.current = true }
    const id = setInterval(() => {
      const l = total - (performance.now() - t0) / 1000
      setLeft(Math.max(0, l))
      if (l > 0) return
      clearInterval(id)
      if (phase === 'ready') { setPhase('rec'); return }
      rec.current = false
      labels.current[labels.current.length - 1].end = count.current
      if (i + 1 < ITEMS.length) { setI(i + 1); setPhase('ready') } else finish()
    }, 100)
    return () => clearInterval(id)
  }, [phase, i, running])   // eslint-disable-line react-hooks/exhaustive-deps

  // the numbers the app measured, next to the sound
  useEffect(() => {
    if (phase !== 'rec' || !live?.voiced) return
    const r = (x: number | null | undefined) => x === null || x === undefined ? -999 : Math.round(x * 10) / 10
    const t = live.timbre
    labels.current[labels.current.length - 1]?.frames.push([r(live.midi), ...[0, 1, 2, 3].map(k => r(live.raw[k])), r(live.larynx), r(t?.ring), r(t?.bright), r(t?.h1h2), r(t?.hnr)])
  }, [live])   // eslint-disable-line react-hooks/exhaustive-deps

  const begin = () => {
    chunks.current = []; labels.current = []; count.current = 0
    setOut(null); setMsg(''); setI(0); setPhase('ready')
    if (!running) onStart()
  }
  const finish = () => {
    const sr = mic.current?.ctx.sampleRate ?? 48000
    const all = new Float32Array(count.current)
    let o = 0; for (const c of chunks.current) { all.set(c, o); o += c.length }
    chunks.current = []
    const x = downsample(all, sr, RATE), rate = sr / Math.max(1, Math.round(sr / RATE))
    const meta = {
      v: 1, columns: ['midi', 'f1', 'f2', 'f3', 'f4', 'larynx', 'ring', 'bright', 'h1h2', 'hnr'], profile,
      items: labels.current.map(l => ({ ...l, start: +(l.start / sr).toFixed(2), end: +(l.end / sr).toFixed(2) })),
    }
    const file = new File([encodeWav(x, rate, meta)], 'voice-samples.wav', { type: 'audio/wav' })
    setOut({ file, url: URL.createObjectURL(file) }); setPhase('done')
  }
  const share = async () => {
    if (!out) return
    if (navigator.canShare?.({ files: [out.file] })) {
      try { await navigator.share({ files: [out.file] }) } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) setMsg('共有できませんでした。「ファイルに保存」を使ってください。') }
    } else setMsg('この端末では共有できません。「ファイルに保存」を使ってください。')
  }

  const it = ITEMS[i]
  return (
    <div className={busy ? 'tm-card' : 'tm-list'}>
      <div className="tm-head">
        <span className="vt-sub-title">🎙 声の見本を録る <small>判定をあなたの声に合わせるため（約1分半）</small></span>
        {busy && <button className="tm-close" onClick={() => { rec.current = false; setPhase('idle') }} aria-label="やめる">✕</button>}
      </div>
      {busy ? <>
        <div className="tm-target"><b className="vs-title">{it.title}</b><span className="tm-rise">{i + 1} / {ITEMS.length}</span></div>
        <div className="tm-how">👉 {it.how}</div>
        <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${phase === 'rec' ? (1 - left / it.sec) * 100 : 0}%`, background: '#f87171' }} /></div>
        <div className={`tm-hint ${phase === 'rec' ? 'ok' : ''}`}>{!running ? '▶ スタートを押してください' : phase === 'rec' ? `🔴 録音中…あと${Math.ceil(left)}秒` : `${Math.ceil(left)}秒後に録音します。息を吸って準備`}</div>
      </> : <>
        {out && <>
          <audio controls src={out.url} style={{ width: '100%' }} />
          <div className="vt-routine-nav">
            <button className="kp-start-btn" onClick={share}>📤 共有する</button>
            <a className="kp-stop-btn vt-ghost" href={out.url} download={out.file.name}>ファイルに保存</a>
          </div>
          {msg && <div className="kp-error">{msg}</div>}
        </>}
        <div className="vt-legend">{ITEMS.length}種類の声を順番に録って、1つのファイルにします。録音は、自分で共有するまで端末の外に出ません。画面を閉じると消えるので、録ったらすぐ共有か保存を。</div>
        <button className="kp-stop-btn vt-ghost" onClick={begin}>{out ? '↺ 録り直す' : '● 録音を始める'}</button>
      </>}
    </div>
  )
}
