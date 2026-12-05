import { useEffect, useRef, useState } from 'react'
import type { TractLive } from '../utils/tractMissions'
import {
  Timbre, TimbreBase, TimbreRel, relTimbre, loadBase, saveBase, PRESETS, loadTimbreCleared, saveTimbreCleared,
  BestVoice, loadBest, saveBest, compareBest,
} from '../utils/timbre'

export type LabLive = TractLive & { timbre: Timbre | null }

const HOLD = 2
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }

/** Voice-colour lab: where the voice sits (dark⇔bright × ring), target colours and "my best voice". */
export function TimbreLab({ live, running, onStart }: { live: LabLive | null; running: boolean; onStart: () => void }) {
  const [base, setBase] = useState<TimbreBase | null>(loadBase)
  const [calib, setCalib] = useState<number | null>(null)
  const calibBuf = useRef<Timbre[]>([])
  const [presetId, setPresetId] = useState<string | null>(null)
  const [held, setHeld] = useState(0)
  const [clearedNow, setClearedNow] = useState(false)
  const [cleared, setCleared] = useState(loadTimbreCleared)
  const [best, setBest] = useState<BestVoice | null>(loadBest)
  const [trail, setTrail] = useState<{ x: number; y: number }[]>([])
  const recent = useRef<{ r: TimbreRel; f1: number; f2: number; vowel: string | null }[]>([])
  const lastT = useRef(0)
  const heldRef = useRef(0)

  const voiced = !!live?.voiced && !!live.timbre
  const rel = voiced && base ? relTimbre(live!.timbre!, base) : null
  const preset = PRESETS.find(p => p.id === presetId) ?? null
  const results = preset && rel && live ? preset.conds.map(c => c.test(rel, live)) : null
  const passing = !!results && results.every(Boolean)

  useEffect(() => {
    const now = performance.now()
    const dt = lastT.current ? Math.min(0.25, (now - lastT.current) / 1000) : 0
    lastT.current = now
    // baseline: 2 s of the everyday voice
    if (calib !== null && voiced) {
      calibBuf.current.push(live!.timbre!)
      const n = calibBuf.current.length
      if (n >= 40) {
        const b = calibBuf.current
        const h = b.map(t => t.h1h2).filter((v): v is number => v !== null)
        const nb = { ring: med(b.map(t => t.ring)), bright: med(b.map(t => t.bright)), h1h2: h.length ? med(h) : null }
        saveBase(nb); setBase(nb); setCalib(null); calibBuf.current = []
      } else setCalib(n / 40)
      return
    }
    if (rel && live) {
      setTrail(t => [...t.slice(-24), { x: rel.bright, y: rel.ring }])
      recent.current.push({ r: rel, f1: live.f1, f2: live.f2, vowel: live.vowel }); if (recent.current.length > 40) recent.current.shift()
    } else if (!voiced) recent.current = []
    if (preset && !clearedNow) {
      const v = passing ? heldRef.current + dt : Math.max(0, heldRef.current - dt * 2)
      heldRef.current = v; setHeld(v)
      if (v >= HOLD) { saveTimbreCleared(preset.id); setCleared(loadTimbreCleared()); setClearedNow(true) }
    }
  }, [live])   // eslint-disable-line react-hooks/exhaustive-deps

  const measure = () => { calibBuf.current = []; setCalib(0); if (!running) onStart() }
  const pick = (id: string) => { setPresetId(id === presetId ? null : id); heldRef.current = 0; setHeld(0); setClearedNow(false); if (!running) onStart() }
  const registerBest = () => {
    const r = recent.current
    if (r.length < 20) return
    const h = r.map(x => x.r.h1h2).filter((v): v is number => v !== null)
    const vs = r.map(x => x.vowel)
    const b: BestVoice = {
      ring: med(r.map(x => x.r.ring)), bright: med(r.map(x => x.r.bright)), h1h2: h.length ? med(h) : null,
      f1: med(r.map(x => x.f1)), f2: med(r.map(x => x.f2)),
      vowel: vs.sort((a, c) => vs.filter(v => v === c).length - vs.filter(v => v === a).length)[0] ?? null,
      date: new Date().toISOString(),
    }
    saveBest(b); setBest(b)
  }
  const cmp = best && rel && live ? compareBest(rel, live, best) : null

  return (
    <div className="tl">
      <div className="vt-sub-title">🎨 声色ラボ <small>のどの形を見ながら、声の色と響きを磨く</small></div>

      {(!base || calib !== null) ? (
        <div className="tl-calib">
          <div>声の色はマイクで大きく変わるので、まず<b>普段の声</b>を基準にします。楽な高さで、いつも通りに「アー」と2秒伸ばしてください。</div>
          {calib !== null
            ? <><div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${calib * 100}%`, background: 'var(--cyan)' }} /></div>
                <div className="tm-hint">{running ? (voiced ? '🎤 そのまま伸ばして…' : '🎤「アー」と声を出してください') : '▶ スタートを押してください'}</div></>
            : <button className="kp-start-btn" onClick={measure}>普段の声を測る</button>}
        </div>
      ) : (
        <>
          <div className="tl-top">
            <TimbreMap rel={rel} trail={trail} zone={preset?.zone ?? null} best={best} />
            <div className="tl-bars">
              <Bar label="響き" value={rel ? rel.ring : null} min={-12} max={16} fmt={v => `${v > 0 ? '+' : ''}${Math.round(v)}dB`} />
              <Bar label="明るさ" value={rel ? rel.bright : null} min={-12} max={12} fmt={v => `${v > 0 ? '+' : ''}${Math.round(v)}dB`} />
              <Bar label="息 ⇔ 芯" value={rel?.h1h2 ?? null} min={-8} max={18} invert fmt={v => v >= 8 ? '息まじり' : v <= -4 ? '押しつけ' : '芯あり'} />
              <Bar label="澄み" value={rel?.hnr ?? null} min={0} max={30} fmt={v => v >= 18 ? '澄んでいる' : v >= 10 ? 'ややかすれ' : 'かすれ'} />
            </div>
          </div>

          {preset && (
            <div className={`tm-card ${clearedNow ? 'cleared' : passing ? 'ok' : ''}`}>
              <div className="tm-head">
                <span className="tm-title">{preset.icon} {preset.title}</span>
                <button className="tm-close" onClick={() => setPresetId(null)} aria-label="閉じる">✕</button>
              </div>
              {clearedNow ? (
                <div className="tm-clear">
                  <div className="tm-clear-big">🎉 クリア！</div>
                  <div className="vt-legend">この感覚を覚えておきましょう。気に入ったら「マイベストに登録」で保存できます。</div>
                  <div className="vt-routine-nav">
                    <button className="kp-start-btn" onClick={registerBest}>⭐ 今の声をマイベストに</button>
                    <button className="kp-stop-btn vt-ghost" onClick={() => { heldRef.current = 0; setHeld(0); setClearedNow(false) }}>↺ もう一度</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="tl-sound">🎧 {preset.sound}</div>
                  <div className="tm-how">👉 {preset.how}</div>
                  <ul className="tl-conds">
                    {preset.conds.map((c, i) => <li key={i} className={results ? (results[i] ? 'ok' : 'ng') : ''}>{results ? (results[i] ? '✓' : '✗') : '・'} {c.label}</li>)}
                  </ul>
                  <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${Math.min(1, held / HOLD) * 100}%`, background: passing ? '#4ade80' : '#22e6ff' }} /></div>
                  <div className={`tm-hint ${passing ? 'ok' : ''}`}>
                    {!running ? '▶ スタートを押してください' : !voiced ? '声を出して伸ばしてください'
                      : passing ? 'その声！ 2秒キープ' : preset.conds.find((c, i) => results && !results[i])?.hint}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="tm-grid">
            {PRESETS.map(p => (
              <button key={p.id} className={`tm-chip ${p.id === presetId ? 'active' : ''} ${cleared[p.id] ? 'done' : ''}`} onClick={() => pick(p.id)}>
                <span className="tm-chip-icon">{p.icon}</span>
                <span className="tm-chip-title">{p.title}</span>
                {cleared[p.id] && <span className="tm-chip-done">✓ クリア</span>}
              </button>
            ))}
          </div>

          <div className="tl-best">
            <div className="tl-best-head">
              <b>⭐ マイベストの声</b>
              {best && <small>{new Date(best.date).toLocaleDateString()} に登録{best.vowel ? `（「${best.vowel}」）` : ''}</small>}
            </div>
            {best && (
              <div className="tl-best-live">
                <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${cmp?.score ?? 0}%`, background: (cmp?.score ?? 0) >= 80 ? '#4ade80' : (cmp?.score ?? 0) >= 60 ? '#facc15' : '#f87171' }} /></div>
                <span className="tl-best-score">{cmp ? `${cmp.score}%` : '—'}</span>
              </div>
            )}
            {best && cmp && <div className="tm-hint">{cmp.score >= 80 ? '✓ マイベストにかなり近い声です！' : cmp.fix ? `👉 ${cmp.fix}` : 'もう少し！'}</div>}
            <div className="vt-legend">先生にほめられた声や、自分で「これだ」と思えた声を出しながら押すと、その声の特徴（響き・明るさ・口と舌の形・閉じ方）を保存します。あとで同じ母音で出して、どれだけ近いかを確認できます。</div>
            <div className="vt-routine-nav">
              <button className="kp-start-btn" disabled={!voiced} onClick={registerBest}>{best ? '今の声で登録しなおす' : '今の声をマイベストに登録'}</button>
              <button className="kp-stop-btn vt-ghost" onClick={measure}>普段の声を測り直す</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Bar({ label, value, min, max, fmt, invert }: { label: string; value: number | null; min: number; max: number; fmt: (v: number) => string; invert?: boolean }) {
  const p = value === null ? 0 : Math.max(0, Math.min(1, (value - min) / (max - min)))
  const pos = invert ? 1 - p : p
  return (
    <div className="tl-bar">
      <span className="tl-bar-lbl">{label}</span>
      <div className="tl-bar-track"><span className="tl-bar-mid" style={{ left: `${(invert ? 1 - (0 - min) / (max - min) : (0 - min) / (max - min)) * 100}%` }} />
        {value !== null && <span className="tl-bar-dot" style={{ left: `${pos * 100}%` }} />}</div>
      <span className="tl-bar-val">{value === null ? '—' : fmt(value)}</span>
    </div>
  )
}

/** Dark⇔bright (x) × ring (y), relative to the everyday voice (centre). */
function TimbreMap({ rel, trail, zone, best }: { rel: TimbreRel | null; trail: { x: number; y: number }[]; zone: { bright: [number, number]; ring: [number, number] } | null; best: BestVoice | null }) {
  const X = (b: number) => 10 + ((Math.max(-12, Math.min(12, b)) + 12) / 24) * 180
  const Y = (r: number) => 112 - ((Math.max(-12, Math.min(16, r)) + 12) / 28) * 102
  return (
    <svg viewBox="0 0 200 128" className="tl-map" aria-label="声色マップ">
      <rect x="4" y="4" width="192" height="114" rx="8" fill="#111827" stroke="#1e293b" />
      <line x1={X(0)} x2={X(0)} y1="8" y2="114" stroke="#1e293b" />
      <line x1="8" x2="192" y1={Y(0)} y2={Y(0)} stroke="#1e293b" />
      {zone && <rect x={X(zone.bright[0])} y={Y(zone.ring[1])} width={X(zone.bright[1]) - X(zone.bright[0])} height={Y(zone.ring[0]) - Y(zone.ring[1])}
        rx="6" fill="rgba(250,204,21,.14)" stroke="#facc15" strokeDasharray="4 3" />}
      {best && <text x={X(best.bright)} y={Y(best.ring) + 4} textAnchor="middle" fontSize="11">⭐</text>}
      <text x={X(0) + 3} y={Y(0) - 3} fontSize="6" fill="#475569">普段の声</text>
      {trail.length > 1 && <polyline points={trail.map(p => `${X(p.x)},${Y(p.y)}`).join(' ')} fill="none" stroke="rgba(34,230,255,.35)" strokeWidth="1.5" />}
      {rel && <circle cx={X(rel.bright)} cy={Y(rel.ring)} r="6" fill="#22e6ff" stroke="#fff" strokeWidth="1.5" />}
      <text x="12" y="126" fontSize="7" fill="#64748b">🌙 暗い・深い</text>
      <text x="188" y="126" textAnchor="end" fontSize="7" fill="#64748b">明るい ☀️</text>
      <text x="10" y="14" fontSize="7" fill="#64748b">🔔 よく響く</text>
      <text x="10" y="110" fontSize="7" fill="#64748b">響き弱い</text>
    </svg>
  )
}
