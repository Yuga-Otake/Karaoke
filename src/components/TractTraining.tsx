import { useEffect, useRef, useState } from 'react'
import type { LabLive } from './TimbreLab'
import { loadProfile, loadBest, relTimbre } from '../utils/timbre'
import {
  DRILLS, DrillRunner, DrillState, TrainingData, daySeed, finishSession, lastScore, levelOf, loadTraining,
  saveTraining, todaysMenu, MAX_LEVEL,
} from '../utils/tractTraining'
import { appendLog, dayKey } from '../utils/vocalExercises'

type Phase = { k: 'idle' } | { k: 'intro'; i: number } | { k: 'run'; i: number } | { k: 'result'; i: number } | { k: 'done'; ups: string[]; downs: string[] }

const drill = (id: string) => DRILLS.find(d => d.id === id)!

/** Daily scored workout for the vocal-tract view. `live` is the latest analysed frame. */
export function TractTraining({ live, running, onStart, onActive }: {
  live: LabLive | null; running: boolean; onStart: () => void; onActive: (on: boolean) => void
}) {
  const [data, setData] = useState<TrainingData>(loadTraining)
  const [phase, setPhase] = useState<Phase>({ k: 'idle' })
  const [menu, setMenu] = useState<string[]>([])
  const [scores, setScores] = useState<Record<string, number>>({})
  const [st, setSt] = useState<DrillState | null>(null)
  const runner = useRef<DrillRunner | null>(null)
  const liveRef = useRef(live); liveRef.current = live
  const base = useRef(loadProfile())
  const t0 = useRef(0)

  const seed = daySeed()
  const hasBase = !!loadProfile(), best = loadBest()
  const preview = todaysMenu(seed, hasBase, !!best)
  const today = dayKey(new Date())
  const scored = data.sessions.filter(s => !s.old)
  const todays = scored.filter(s => dayKey(new Date(s.date)) === today)
  const streak = (() => {
    const days = new Set(data.sessions.map(s => dayKey(new Date(s.date))))
    const d = new Date(); if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1)
    let n = 0; while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1) }
    return n
  })()

  const active = phase.k !== 'idle'
  useEffect(() => { onActive(active) }, [active])   // eslint-disable-line react-hooks/exhaustive-deps

  const begin = () => {
    base.current = loadProfile()
    const m = todaysMenu(seed, !!base.current, !!loadBest())
    setMenu(m); setScores({}); setPhase({ k: 'intro', i: 0 }); t0.current = performance.now()
    if (!running) onStart()
  }
  const go = (i: number) => {
    const id = menu[i]
    runner.current = drill(id).make(levelOf(data, id), seed + i, loadBest())
    setSt(null); setPhase({ k: 'run', i })
    if (!running) onStart()
  }
  /** Keep the score, unless the voice could hardly be measured. */
  const record = (id: string, s: DrillState | null) => setScores(sc => {
    const { [id]: _drop, ...rest } = sc
    return s?.unjudged ? rest : { ...rest, [id]: s?.score ?? 0 }
  })
  const finish = (sc: Record<string, number>) => {
    if (!Object.keys(sc).length) { setPhase({ k: 'idle' }); return }      // everything skipped or unmeasurable
    const r = finishSession(data, sc)
    saveTraining(r.data); setData(r.data)
    const vals = Object.values(sc)
    if (vals.length) appendLog({ date: new Date().toISOString(), kind: 'tract', exercise: 'tract', score: r.data.sessions[r.data.sessions.length - 1].total, seconds: Math.round((performance.now() - t0.current) / 1000) })
    setPhase({ k: 'done', ups: r.ups, downs: r.downs })
  }
  const next = (i: number, sc = scores) => { if (i + 1 < menu.length) setPhase({ k: 'intro', i: i + 1 }); else finish(sc) }

  // drive the running drill on a fixed clock (live only updates while there is sound)
  useEffect(() => {
    if (phase.k !== 'run' || !running) return
    let last = performance.now()
    const id = setInterval(() => {
      const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now
      const l = liveRef.current
      const rel = l?.voiced && l.timbre && base.current ? relTimbre(l.timbre, base.current, l.vowel, l.midi) : null
      const s = runner.current!.update(l?.voiced ? l : null, rel, dt)
      setSt(s)
      if (s.done) {
        clearInterval(id)
        record(menu[phase.i], s)
        setPhase({ k: 'result', i: phase.i })
      }
    }, 100)
    return () => clearInterval(id)
  }, [phase, running])   // eslint-disable-line react-hooks/exhaustive-deps

  if (phase.k === 'idle') {
    const recent = scored.slice(-14)
    return (
      <div className="tm-card tt-card">
        <div className="tt-head">
          <span className="tt-title">🏋️ 今日ののどトレ</span>
          <span className="tt-meta">約4分{streak > 0 && <> ・ 🔥 {streak}日連続</>}</span>
        </div>
        <div className="tt-menu">
          {preview.map(id => {
            const d = drill(id), ls = lastScore(data, id)
            return (
              <div key={id} className="tt-item">
                <span className="tt-item-icon">{d.icon}</span>
                <span className="tt-item-title">{d.title}</span>
                <span className="tt-lv">Lv{levelOf(data, id)}</span>
                <span className="tt-last">{ls !== null ? `前回 ${ls}` : 'NEW'}</span>
              </div>
            )
          })}
        </div>
        {!hasBase && <div className="vt-legend">💡 下の「声色ラボ」で普段の声を測ると、響きや声色のメニューも加わります。{data.sessions.some(s => s.old) && '採点を正確にしたので、声色と喉仏のレベルはLv1からやり直しです（連続日数はそのまま）。'}</div>}
        {recent.length > 1 && <Trend sessions={recent.map(s => s.total)} />}
        <button className="kp-start-btn tt-go" onClick={begin}>{todays.length ? `もう一度（今日 ${Math.max(...todays.map(s => s.total))}点）` : '▶ のどトレを始める'}</button>
        <div className="vt-legend">毎日メニューの一部と順番が入れ替わります。85点以上で次のレベルへ（最大Lv{MAX_LEVEL}）。</div>
      </div>
    )
  }

  if (phase.k === 'done') {
    const total = data.sessions[data.sessions.length - 1]?.total ?? 0
    const prev = scored.length > 1 ? scored[scored.length - 2].total : null
    return (
      <div className="tm-card tt-card cleared">
        <div className="tt-head"><span className="tt-title">🏁 今日ののどトレ 完了</span><span className="tt-meta">🔥 {streak}日連続</span></div>
        <div className="tt-total">{total}<small>点</small>{prev !== null && <Diff d={total - prev} />}</div>
        <div className="tt-menu">
          {menu.filter(id => id in scores).map(id => {
            const d = drill(id)
            const prevS = (() => { for (let i = scored.length - 2; i >= 0; i--) if (id in scored[i].scores) return scored[i].scores[id]; return null })()
            return (
              <div key={id} className="tt-item">
                <span className="tt-item-icon">{d.icon}</span>
                <span className="tt-item-title">{d.title}</span>
                <span className="tt-score">{scores[id]}</span>
                {prevS !== null && <Diff d={scores[id] - prevS} />}
                {phase.ups.includes(id) && <span className="tt-up">Lv{levelOf(data, id)}へ↑</span>}
                {phase.downs.includes(id) && <span className="tt-down">Lv{levelOf(data, id)}で復習</span>}
              </div>
            )
          })}
        </div>
        <Trend sessions={scored.slice(-14).map(s => s.total)} />
        <div className="vt-routine-nav">
          <button className="kp-start-btn" onClick={() => setPhase({ k: 'idle' })}>OK</button>
          <button className="kp-stop-btn vt-ghost" onClick={begin}>↺ もう一度</button>
        </div>
      </div>
    )
  }

  const i = phase.i, id = menu[i], d = drill(id), lv = levelOf(data, id)
  const head = (
    <div className="tt-head">
      <span className="tt-title">{d.icon} {d.title} <span className="tt-lv">Lv{lv}</span></span>
      <span className="tt-steps">{menu.map((m, j) => <span key={m} className={j < i ? 'done' : j === i ? 'now' : ''} />)}</span>
      <button className="tm-close" onClick={() => setPhase({ k: 'idle' })} aria-label="やめる">✕</button>
    </div>
  )

  if (phase.k === 'intro') return (
    <div className="tm-card tt-card">
      {head}
      <div className="tm-how">👉 {d.how(lv)}</div>
      <div className="vt-legend">{d.why}</div>
      <div className="vt-routine-nav">
        <button className="kp-start-btn" onClick={() => go(i)}>▶ スタート（{40}秒）</button>
        <button className="kp-stop-btn vt-ghost" onClick={() => next(i)}>スキップ</button>
      </div>
    </div>
  )

  if (phase.k === 'result' && !(id in scores)) return (
    <div className="tm-card tt-card">
      {head}
      <div className="tm-hint">🤔 声を正しく測れなかったので、点は付けませんでした</div>
      <div className="vt-legend">{id === 'yawn' || id === 'siren' ? '喉仏は「アー」で、口の形を変えずに出すと判定できます。「📷 カメラで顔もチェック」をオンにすると、唇が動いていないことを確かめられるので判定しやすくなります。' : '「普段の声」を測ったときと同じ母音・近い高さで出してみてください。'}</div>
      <div className="vt-routine-nav">
        <button className="kp-start-btn" onClick={() => go(i)}>↺ もう一度</button>
        <button className="kp-stop-btn vt-ghost" onClick={() => next(i)}>点なしで次へ</button>
      </div>
    </div>
  )

  if (phase.k === 'result') {
    const sc = scores[id] ?? 0, ls = lastScore(data, id)
    return (
      <div className={`tm-card tt-card ${sc >= 80 ? 'cleared' : ''}`}>
        {head}
        <div className="tt-total">{sc}<small>点</small>{ls !== null && <Diff d={sc - ls} />}</div>
        <div className="vt-legend">{sc >= 85 ? '🎉 すばらしい！次回はレベルアップ' : sc >= 60 ? 'いい感じ！' : sc >= 30 ? 'もう少し。ヒントを意識して' : '難しければ、チャレンジで感覚をつかんでから'}</div>
        <div className="vt-routine-nav">
          <button className="kp-start-btn" onClick={() => next(i)}>{i + 1 < menu.length ? '次へ ▶' : '結果を見る ▶'}</button>
          <button className="kp-stop-btn vt-ghost" onClick={() => go(i)}>↺ やり直す</button>
        </div>
      </div>
    )
  }

  // running
  return (
    <div className={`tm-card tt-card ${st?.passing ? 'ok' : ''}`}>
      {head}
      <div className="tm-target">
        <span className="tm-target-lbl">目標</span>
        <b>{st?.goal ?? ''}</b>
        <span className="tm-rise">{st?.status ?? ''}</span>
        <span className="tt-time">⏱ {Math.ceil(st?.timeLeft ?? 40)}</span>
      </div>
      <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${(st?.progress ?? 0) * 100}%`, background: st?.passing ? '#4ade80' : '#22e6ff' }} /></div>
      <div className={`tm-hint ${st?.passing ? 'ok' : ''}`}>{!running ? '▶ スタートを押してください' : st?.hint || '声を出してください'}</div>
      <div className="tt-run-foot">
        <span>スコア {st?.score ?? 0}</span>
        <button className="kp-stop-btn vt-ghost" onClick={() => { runner.current = null; record(id, st); setPhase({ k: 'result', i }) }}>ここで終える</button>
      </div>
    </div>
  )
}

function Diff({ d }: { d: number }) {
  if (d === 0) return <span className="tt-diff">±0</span>
  return <span className={`tt-diff ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? `↑${d}` : `↓${-d}`}</span>
}

function Trend({ sessions }: { sessions: number[] }) {
  const W = 280, H = 50, n = sessions.length
  const x = (i: number) => n < 2 ? W / 2 : 6 + (i * (W - 12)) / (n - 1)
  const y = (v: number) => H - 6 - (v / 100) * (H - 12)
  return (
    <svg className="tt-trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="最近の点数">
      <line x1="0" x2={W} y1={y(85)} y2={y(85)} stroke="#4ade8055" strokeDasharray="3 3" />
      <polyline fill="none" stroke="var(--cyan)" strokeWidth="2" points={sessions.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
      {sessions.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === n - 1 ? 3.5 : 2} fill="var(--cyan)" />)}
      <text x="4" y="10" fontSize="9" fill="#9aa">最近{n}回</text>
    </svg>
  )
}
