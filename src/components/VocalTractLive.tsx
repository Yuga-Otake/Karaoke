import { useEffect, useRef, useState } from 'react'
import { MISSIONS, MissionRunner, MissionState, loadCleared, noteText, saveCleared } from '../utils/tractMissions'
import { openMic } from '../utils/audioUtils'
import { PitchTracker } from '../utils/pitchTracker'
import { midiName } from '../utils/vocalExercises'
import { TimbreLab, LabLive } from './TimbreLab'
import { TractTraining } from './TractTraining'
import { loadProfile, measureTimbre, personalVowels, TimbreSmoother, VoiceProfile } from '../utils/timbre'
import { FaceCoach } from './FaceCoach'
import { VoiceProfileSetup } from './VoiceProfileSetup'
import { VoiceSamples } from './VoiceSamples'
import { analyzeTract, articulation, LipShape, TractTracker, VOWEL_REF } from '../utils/vocalTract'

// Real-time "inside the throat" view: from the voice's resonances (formants) estimate the tongue,
// jaw, lips and larynx height, and draw them as a side view of the head.

const TICK_MS = 50

type Live = LabLive



export function VocalTractLive() {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<Live | null>(null)
  const [hist, setHist] = useState<{ midi: number | null; lar: number | null }[]>([])

  const [profile, setProfile] = useState<VoiceProfile | null>(loadProfile)
  const [measuring, setMeasuring] = useState(false)      // measuring the everyday voice
  const [sampling, setSampling] = useState(false)        // recording voice samples
  const profileRef = useRef(profile); profileRef.current = profile
  const micRef = useRef<{ ctx: AudioContext; stream: MediaStream } | null>(null)
  const lipsRef = useRef<{ t: number; shape: LipShape } | null>(null)

  useEffect(() => {
    if (!running) return
    let stop = false, close: (() => void) | null = null
    ;(async () => {
      let mic: Awaited<ReturnType<typeof openMic>>
      try { mic = await openMic(2048) } catch {
        setError('マイクにアクセスできません。ブラウザの権限を確認してください。'); setRunning(false); return
      }
      if (stop) { mic.close(); return }
      close = mic.close; micRef.current = mic
      const sr = mic.ctx.sampleRate
      const tracker = new PitchTracker(sr)
      const tract = new TractTracker()
      const smooth = new TimbreSmoother()
      const buf = new Float32Array(2048)
      const spec = new Float32Array(mic.analyser.frequencyBinCount)
      const t0 = performance.now()
      while (!stop && performance.now() - t0 < 400) { mic.analyser.getFloatTimeDomainData(buf); tracker.calibrate(buf); await new Promise(r => setTimeout(r, 25)) }
      while (!stop) {
        mic.analyser.getFloatTimeDomainData(buf)
        const fr = tracker.process(buf)
        const voiced = fr.midi !== null
        const f0 = voiced ? 440 * Math.pow(2, (fr.midi! - 69) / 12) : 0
        const frame = voiced ? analyzeTract(buf, sr, f0) : null
        tract.personal = profileRef.current ? personalVowels(profileRef.current) : null
        const lips = lipsRef.current && performance.now() - lipsRef.current.t < 300 ? lipsRef.current.shape : null
        const st = tract.push(frame, voiced, f0, lips)
        let timbre = null
        if (st && frame) {
          mic.analyser.getFloatFrequencyData(spec)
          const t = measureTimbre(spec, sr, mic.analyser.fftSize, f0, fr.ap, frame, st.raw)
          if (t) timbre = smooth.push(t)
        } else if (!voiced) smooth.push(null)
        if (st) {
          const ar = articulation(st.f[0], st.f[1], st.f[2])
          setLive({ voiced: true, midi: fr.midi, f1: st.f[0], f2: st.f[1], f3: st.f[2], ...ar, larynx: st.larynx, note: st.note, raw: st.raw, vowel: st.vowel, timbre })
          setHist(h => [...h.slice(-160), { midi: fr.midi, lar: st.larynx }])
        } else {
          setLive(l => l && { ...l, voiced: false, midi: null })
          setHist(h => [...h.slice(-160), { midi: voiced ? fr.midi : null, lar: null }])
        }
        await new Promise(r => setTimeout(r, TICK_MS))
      }
    })()
    return () => { stop = true; micRef.current = null; close?.() }
  }, [running])

  const start = () => { setError(null); setLive(null); setHist([]); setRunning(true) }

  const [training, setTraining] = useState(false)

  // ── challenges ──
  const [missionId, setMissionId] = useState<string | null>(null)
  const [ms, setMs] = useState<MissionState | null>(null)
  const [cleared, setCleared] = useState(loadCleared)
  const runner = useRef<MissionRunner | null>(null)
  const lastT = useRef(0)
  const wasCleared = useRef(false)
  const mission = MISSIONS.find(m => m.id === missionId) ?? null
  const pick = (id: string | null) => {
    setMissionId(id); setMs(null)
    runner.current = id ? new MissionRunner(MISSIONS.find(m => m.id === id)!) : null
    lastT.current = 0; wasCleared.current = false
    if (id && !running) start()
  }
  useEffect(() => {
    const r = runner.current
    if (!r || !running) return
    const now = performance.now()
    const dt = lastT.current ? Math.min(0.25, (now - lastT.current) / 1000) : 0
    lastT.current = now
    const st = r.update(live, dt)
    if (st.cleared && !wasCleared.current && missionId) { saveCleared(missionId); setCleared(loadCleared()) }
    wasCleared.current = st.cleared
    setMs(st)
  }, [live, hist])   // eslint-disable-line react-hooks/exhaustive-deps
  const nextMission = () => {
    const i = MISSIONS.findIndex(m => m.id === missionId)
    const n = MISSIONS.slice(i + 1).find(m => !cleared[m.id]) ?? MISSIONS[(i + 1) % MISSIONS.length]
    pick(n.id)
  }
  const target = mission && ms ? (mission.steps[ms.step].target.match(/^「(.)」$/)?.[1] ?? null) : null

  const lar = live?.larynx ?? null
  const larUp = lar !== null && lar <= -5
  const tips: string[] = []
  if (live?.voiced) {
    if (larUp) tips.push(`出だしより喉仏が上がっています。あくびの始まりのように喉の奥を広げ、あごを引いて。`)
    else if (lar !== null && lar <= -2.5) tips.push('喉仏が少し上がり気味です。息の流れで音を上げるイメージで。')
    if (live.vowel === 'ア' && live.open < 0.55) tips.push('「ア」にしては口の開きが小さめ。あごをストンと下げましょう。')
    if (live.vowel === 'オ' && live.round < 0.35) tips.push('「オ」は唇を少し丸く前へ。')
    if (live.vowel === 'ウ' && live.round < 0.3) tips.push('「ウ」は唇を軽くすぼめて前へ。')
  }

  return (
    <div className="vt-panel">
      <div className="vt-hint">
        💬 声の響き（フォルマント）から、<b>舌・あご・唇・喉仏</b>の位置を推定して、横から見たのどの断面をリアルタイムで動かします。
        いろいろな母音や高さで声を出して、のどの中がどう動くか見てみましょう。
      </div>
      <div className="kp-settings">
        {!running
          ? <button className="kp-start-btn" onClick={start}>▶ スタート</button>
          : <button className="kp-stop-btn" onClick={() => setRunning(false)}>■ 停止</button>}
      </div>
      {error && <div className="kp-error">⚠ {error}</div>}

      {!mission && !measuring && !sampling && <TractTraining live={live} running={running} onStart={start} onActive={setTraining} />}

      {mission && (
        <div className={`tm-card ${ms?.cleared ? 'cleared' : ms?.passing ? 'ok' : ''}`}>
          <div className="tm-head">
            <span className="tm-title">{mission.icon} {mission.title}</span>
            {mission.steps.length > 1 && (
              <span className="tm-steps">{mission.steps.map((st, i) => (
                <span key={i} className={i < (ms?.step ?? 0) || ms?.cleared ? 'done' : i === (ms?.step ?? 0) ? 'now' : ''}>{st.target.replace(/[「」]/g, '')}</span>
              ))}</span>
            )}
            <button className="tm-close" onClick={() => pick(null)} aria-label="チャレンジをやめる">✕</button>
          </div>
          {ms?.cleared ? (
            <div className="tm-clear">
              <div className="tm-clear-big">🎉 クリア！</div>
              <div className="vt-legend">{mission.why}</div>
              <div className="vt-routine-nav">
                <button className="kp-start-btn" onClick={nextMission}>次のチャレンジ ▶</button>
                <button className="kp-stop-btn vt-ghost" onClick={() => pick(mission.id)}>↺ もう一度</button>
              </div>
            </div>
          ) : (
            <>
              <div className="tm-how">{mission.how}</div>
              <div className="tm-target">
                <span className="tm-target-lbl">目標</span>
                <b>{mission.steps[ms?.step ?? 0].target}</b>
                {mission.id.startsWith('siren') && ms && <span className="tm-rise">{ms.failed ? '✗ やり直し' : `${Math.max(0, Math.round(ms.rise))}音上`}</span>}
              </div>
              <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${(ms?.progress ?? 0) * 100}%`, background: ms?.passing ? '#4ade80' : '#22e6ff' }} /></div>
              <div className={`tm-hint ${ms?.passing ? 'ok' : ''}`}>{!running ? '▶ スタートを押してください' : ms?.hint ?? '声を出してください'}</div>
            </>
          )}
        </div>
      )}

      <div className="vtl-main">
        <TractSvg live={live} />
        <div className="vtl-side">
          <div className="vtl-big">
            <span className="vtl-vowel">{live?.voiced ? (live.vowel ?? '…') : '—'}</span>
            <span className="vtl-note">{live?.voiced && live.midi !== null ? midiName(Math.round(live.midi)) : ''}</span>
          </div>
          <LarynxMeter value={live?.voiced ? lar : null} />
        </div>
      </div>
      {live?.voiced && lar === null && live.note !== 'ref' && <div className="vt-legend">喉仏：{noteText(live.note)}</div>}
      <FaceCoach active={false} getVoice={() => null} onFrame={f => { lipsRef.current = { t: performance.now(), shape: { open: f.open, width: f.width } } }} />
      {measuring && <VoiceProfileSetup live={live} running={running} onStart={start} mic={micRef} onDone={p => { if (p) setProfile(p); setMeasuring(false) }} />}
      {!training && !measuring && !sampling && <TimbreLab live={live} running={running} onStart={start} profile={profile} onMeasure={() => { pick(null); setMeasuring(true) }} />}
      {!mission && !training && !measuring && !sampling && live?.voiced && <ul className="vt-tips">{tips.map((t, i) => <li key={i}>💡 {t}</li>)}{!tips.length && <li>✓ いい状態です</li>}</ul>}

      <div className="vtl-row">
        <VowelChart live={live} target={target} />
        <History hist={hist} />
      </div>

      {!training && !measuring && !sampling && <div className="tm-list">
        <div className="vt-sub-title">🎯 チャレンジ <small>クリア {MISSIONS.filter(m => cleared[m.id]).length} / {MISSIONS.length}</small></div>
        <div className="tm-grid">
          {MISSIONS.map(m => (
            <button key={m.id} className={`tm-chip ${m.id === missionId ? 'active' : ''} ${cleared[m.id] ? 'done' : ''}`} onClick={() => pick(m.id)}>
              <span className="tm-chip-icon">{m.icon}</span>
              <span className="tm-chip-title">{m.title}</span>
              {cleared[m.id] && <span className="tm-chip-done">✓ クリア</span>}
            </button>
          ))}
        </div>
      </div>}

      {!training && !measuring && !mission && <VoiceSamples live={live} running={running} onStart={start} mic={micRef} profile={profile} onActive={setSampling} />}

      <details className="vd-more">
        <summary>おすすめの使い方</summary>
        <div className="vd-check">① <b>ア・イ・ウ・エ・オ</b>をゆっくり順番に。舌が前後、あごが上下に動くのを見ましょう。</div>
        <div className="vd-check">② <b>サイレン</b>：「アー」で口の形を変えずに、低い音から高い音へゆっくり上げる。右の喉仏メーターと下のグラフの線が、高い音でも上がらなければ合格です。</div>
        <div className="vd-check">③ <b>あくびのど</b>：「アー」と伸ばしながら、口の形はそのままで、あくびの始まりのように喉の奥を広げる。喉仏が下がる（メーターが下に動く）感覚をつかんだら、そのまま歌ってみましょう。</div>
      </details>
      <div className="vt-legend">
        ✱ 声の響きからの推定図で、実際の形を撮影したものではありません。とても高い声（目安：女性のソプラノ域）や、息の多い声・ささやき声では精度が下がります。
        喉仏は、声の出だし（同じ母音で伸ばし始めた最初の約1秒）と比べた響きの変化から推定します。音だけで唇の動きと見分けられるのは主に「ア」なので、それ以外や口の形が動いたときは「判定できません」と出ます。
      </div>
    </div>
  )
}

/** Side view of the head (facing right) with the tongue, jaw, lips and larynx placed from the estimate. */
function TractSvg({ live }: { live: Live | null }) {
  const on = !!live?.voiced
  const open = on ? live!.open : 0.3, front = on ? live!.front : 0.5, round = on ? live!.round : 0.15
  const lar = on && live!.larynx !== null ? Math.max(-15, Math.min(15, live!.larynx!)) : 0
  const jaw = open * 14                              // jaw drop (px)
  const lx = 94, ly = 178 + lar * 1.4                // larynx (shorter tract → higher)
  const lipX = 171 + round * 6                       // lips push forward when rounded
  const gap = Math.max(0.8, 1 + open * 9 - round * 3)
  const upY = 101, loY = upY + gap + jaw * 0.75      // lip opening
  // tongue: dorsum front/back from F2, high/low from F1 (+ jaw)
  const hx = 114 + front * 28, hy = 93 + open * 20 + jaw * 0.35
  const rootX = 97 + front * 9                       // tongue root forward for front vowels = wider pharynx
  const tipX = 158, tipY = 112 + jaw * 0.85
  const larColor = lar <= -5 ? '#f87171' : lar <= -2.5 ? '#facc15' : '#4ade80'
  const tongue = `M${tipX},${tipY}
    C${tipX - 4},${tipY - 8} ${hx + 16},${hy - 2} ${hx},${hy}
    C${hx - 14},${hy + 1} ${rootX - 2},${hy + 10} ${rootX},${hy + 30}
    L${rootX + 1},152 C${rootX + 2},160 ${lx + 14},160 ${lx + 20},158
    C${130},${150 + jaw * 0.6} ${150},${128 + jaw} ${tipX - 2},${tipY + 5} Z`
  const air = `M${lipX - 3},${upY} C160,96 150,90 130,88 C116,87 104,88 96,96
    L88,104 L89,${ly - 6} L${lx + 18},${ly - 6} L${rootX + 1},152 L${rootX},${hy + 30}
    C${rootX - 2},${hy + 10} ${hx - 14},${hy + 1} ${hx},${hy} C${hx + 16},${hy - 2} ${tipX - 4},${tipY - 8} ${tipX},${tipY}
    L${lipX - 3},${loY} Z`
  return (
    <svg viewBox="22 4 172 216" className="vtl-svg" aria-label="のどの断面（推定）">
      {/* head & neck */}
      <path d={`M70,10 C104,4 134,10 146,30 C152,40 154,50 160,58 L178,80 L166,90
        C170,92 172,95 ${lipX},${upY - 2} L${lipX - 2},${upY + 1}
        L${lipX - 2},${loY - 1} C${lipX + 1},${loY + 2} ${lipX},${loY + 6} ${lipX - 4},${loY + 9}
        C163,${128 + jaw} 166,${136 + jaw} 160,${142 + jaw} C150,${148 + jaw * 0.7} 134,${150 + jaw * 0.4} 124,156
        L128,220 L68,220 L66,152 C40,140 26,112 26,78 C26,40 42,14 70,10 Z`}
        fill="#1e293b" stroke="#334155" strokeWidth="1.5" />
      {/* airway */}
      <path d={air} fill="rgba(34,230,255,.18)" />
      {/* tongue */}
      <path d={tongue} fill="#f472b6" fillOpacity=".88" stroke="#db2777" strokeWidth="1" />
      <path d={`M${hx - 6},${hy + 14} Q${hx + 4},${hy + 8} ${hx + 18},${hy + 12}`} fill="none" stroke="#db2777" strokeWidth=".8" opacity=".6" />
      {/* hard palate, soft palate, pharynx wall */}
      <path d="M160,96 C152,90 140,86 126,86 C116,86 108,88 103,90" fill="none" stroke="#cbd5e1" strokeWidth="3" strokeLinecap="round" />
      <path d="M103,90 C97,92 93,97 93,104" fill="none" stroke="#f472b6" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M87,98 L88,200" fill="none" stroke="#64748b" strokeWidth="2.5" strokeLinecap="round" />
      {/* epiglottis */}
      <path d={`M${rootX + 3},152 Q${rootX - 2},146 ${rootX - 4},138`} fill="none" stroke="#f9a8d4" strokeWidth="2" strokeLinecap="round" />
      {/* teeth */}
      <path d="M163,95 L163,102" stroke="#f1f5f9" strokeWidth="3" strokeLinecap="round" />
      <path d={`M161,${110 + jaw * 0.8} L161,${104 + jaw * 0.8}`} stroke="#f1f5f9" strokeWidth="3" strokeLinecap="round" />
      {/* lips */}
      <path d={`M166,93 Q${lipX + 2},${upY - 3} ${lipX - 2},${upY + 1}`} fill="none" stroke="#fb7185" strokeWidth="3.5" strokeLinecap="round" />
      <path d={`M${lipX - 2},${loY - 1} Q${lipX + 2},${loY + 3} ${lipX - 3},${loY + 8}`} fill="none" stroke="#fb7185" strokeWidth="3.5" strokeLinecap="round" />
      {/* larynx, vocal folds, trachea */}
      <path d={`M${lx},${ly + 8} L${lx - 1},220 M${lx + 18},${ly + 8} L${lx + 19},220`} stroke="#475569" strokeWidth="2" />
      <ellipse cx={lx + 9} cy={178} rx="12" ry="7.5" fill="none" stroke="#475569" strokeDasharray="3 2" />
      <ellipse cx={lx + 9} cy={ly} rx="12" ry="7.5" fill={larColor} fillOpacity=".3" stroke={larColor} strokeWidth="2" />
      <path d={`M${lx + 1},${ly} L${lx + 17},${ly}`} stroke={larColor} strokeWidth="2.5" strokeLinecap="round" />
      <text x={lx + 26} y={ly + 3} fontSize="8" fill={larColor}>喉仏</text>
      {/* labels */}
      <text x="126" y="80" fontSize="6.5" fill="#94a3b8">上あご</text>
      <text x={hx - 6} y={hy + 24} fontSize="7" fill="#fff" opacity=".85">舌</text>
      {!on && <text x="108" y="214" textAnchor="middle" fontSize="9" fill="#64748b">声を出すと動きます</text>}
    </svg>
  )
}

function LarynxMeter({ value }: { value: number | null }) {
  const v = value === null ? null : Math.max(-15, Math.min(15, value))
  const y = (x: number) => 50 + (x / 15) * 44         // shorter tract (−) = up
  const color = v === null ? '#475569' : v <= -5 ? '#f87171' : v <= -2.5 ? '#facc15' : '#4ade80'
  return (
    <div className="vtl-meter">
      <div className="vtl-meter-lbl">喉仏<small>（出だし比）</small></div>
      <svg viewBox="0 0 44 100" className="vtl-meter-svg">
        <rect x="16" y="4" width="12" height="92" rx="6" fill="#111827" stroke="#1e293b" />
        <rect x="16" y="4" width="12" height={y(-5) - 4} rx="6" fill="rgba(248,113,113,.3)" />
        <line x1="12" x2="32" y1="50" y2="50" stroke="#64748b" />
        {v !== null && <circle cx="22" cy={y(v)} r="6" fill={color} />}
        <text x="2" y="12" fontSize="8" fill="#f87171">上</text>
        <text x="2" y="96" fontSize="8" fill="#64748b">下</text>
      </svg>
      <div className="vtl-meter-val" style={{ color }}>{v === null ? '—' : v <= -5 ? '上がっている' : v <= -2.5 ? 'やや上' : v >= 3 ? '下がっている' : '安定'}</div>
    </div>
  )
}

function VowelChart({ live, target }: { live: Live | null; target?: string | null }) {
  const X = (f2: number) => 12 + ((Math.log(Math.min(2600, Math.max(700, f2))) - Math.log(700)) / (Math.log(2600) - Math.log(700))) * 176
  const Y = (f1: number) => 10 + ((Math.min(900, Math.max(250, f1)) - 250) / 650) * 96
  return (
    <svg viewBox="0 0 200 124" className="vtl-chart" aria-hidden="true">
      <rect x="4" y="4" width="192" height="108" rx="8" fill="#111827" stroke="#1e293b" />
      {VOWEL_REF.map(([n, f1, f2]) => (
        <g key={n}>
          {n === target && <circle cx={X(f2)} cy={Y(f1)} r="13" fill="rgba(250,204,21,.18)" stroke="#facc15" strokeDasharray="3 2" />}
          <text x={X(f2)} y={Y(f1) + 4} textAnchor="middle" fontSize="12" fill={n === target ? '#facc15' : '#64748b'} fontWeight={n === target ? 700 : 400}>{n}</text>
        </g>
      ))}
      {live?.voiced && <circle cx={X(live.f2)} cy={Y(live.f1)} r="6" fill="#22e6ff" stroke="#fff" strokeWidth="1.5" style={{ transition: 'cx .1s, cy .1s' }} />}
      <text x="100" y="121" textAnchor="middle" fontSize="7" fill="#64748b">← 舌が奥　　舌が前 →</text>
      <text x="192" y="14" textAnchor="end" fontSize="7" fill="#64748b">口が狭い ↑</text>
      <text x="192" y="108" textAnchor="end" fontSize="7" fill="#64748b">口が広い ↓</text>
    </svg>
  )
}

/** Last ~8 s: pitch (purple) and larynx height (green/red), to check a siren. */
function History({ hist }: { hist: { midi: number | null; lar: number | null }[] }) {
  const n = 160, w = 200, h = 124
  const ms = hist.map(p => p.midi).filter((m): m is number => m !== null)
  const lo = ms.length ? Math.min(...ms) - 2 : 48, hi = ms.length ? Math.max(...ms) + 2 : 72
  const x = (i: number) => 6 + ((i + n - hist.length) / n) * (w - 12)
  const yp = (m: number) => 10 + (1 - (m - lo) / Math.max(1, hi - lo)) * 96
  const yl = (l: number) => 58 + Math.max(-15, Math.min(15, l)) * 3     // up = shorter
  const line = (pick: (p: { midi: number | null; lar: number | null }) => number | null, y: (v: number) => number) => {
    let d = '', pen = false
    hist.forEach((p, i) => { const v = pick(p); if (v === null) { pen = false; return } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true })
    return d
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="vtl-chart" aria-hidden="true">
      <rect x="4" y="4" width="192" height="108" rx="8" fill="#111827" stroke="#1e293b" />
      <line x1="6" x2="194" y1={yl(-5)} y2={yl(-5)} stroke="rgba(248,113,113,.4)" strokeDasharray="3 3" />
      <path d={line(p => p.midi, yp)} fill="none" stroke="#a855f7" strokeWidth="2" />
      <path d={line(p => p.lar, yl)} fill="none" stroke="#4ade80" strokeWidth="2" />
      <text x="10" y="16" fontSize="7" fill="#a855f7">━ 音の高さ</text>
      <text x="10" y="26" fontSize="7" fill="#4ade80">━ 喉仏（上ほど上がる）</text>
      <text x="100" y="121" textAnchor="middle" fontSize="7" fill="#64748b">直近8秒</text>
    </svg>
  )
}
