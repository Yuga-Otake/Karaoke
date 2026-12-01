import { useRef, useState } from 'react'
import { GlottalReport, referencePulse, foldModeOf, FoldMode } from '../utils/glottal'
import { useAnimatedCanvas } from './vtShared'

const MODE_COLOR: Record<FoldMode, string> = { pressed: '#f87171', balanced: '#4ade80', breathy: '#facc15' }
const MODE_LABEL: Record<FoldMode, string> = { pressed: '押しつけ気味（詰まった声）', balanced: 'ちょうどいい', breathy: '閉じきらない（息もれの声）' }
const CYCLE_SEC = 1.6
const REF = referencePulse()

/** Slow-motion vocal folds (top view) driven by the estimated airflow, plus the flow waveform. */
function FoldAnimation({ g, playing }: { g: GlottalReport; playing: boolean }) {
  const mode = foldModeOf(g.naq)
  const color = MODE_COLOR[mode]
  const phaseRef = useRef(0)
  const lastRef = useRef(0)
  const canvas = useAnimatedCanvas((ctx, w, h) => {
    const now = performance.now() / 1000
    if (playing) phaseRef.current = (phaseRef.current + (lastRef.current ? (now - lastRef.current) / CYCLE_SEC : 0)) % 1
    lastRef.current = now
    const ph = phaseRef.current
    const at = (p: number[], x: number) => p[Math.min(63, Math.max(0, Math.round(x * 63)))]
    const open = at(g.pulse, ph)
    const leak = mode === 'breathy' ? 0.15 : 0

    // ── folds (left square) ──
    const S = Math.min(h, w * 0.42), cx = S / 2, top = 18, bot = S - 14
    ctx.fillStyle = '#1e293b'; ctx.strokeStyle = '#334155'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.ellipse(cx, S / 2, S * 0.42, S * 0.46, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
    ctx.fillStyle = '#64748b'; ctx.font = '9px sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('前', cx, 12); ctx.fillText('後ろ', cx, S - 2)
    const gap = 2 + (S * 0.16) * Math.max(open, leak)
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx, top)
      ctx.quadraticCurveTo(cx + side * gap * 0.55, (top + bot) * 0.55, cx + side * gap, bot)
      ctx.lineTo(cx + side * (gap + S * 0.17), bot)
      ctx.quadraticCurveTo(cx + side * S * 0.26, (top + bot) * 0.5, cx + side * 6, top)
      ctx.closePath()
      ctx.fillStyle = color; ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1
    }
    if (Math.max(open, leak) > 0.12) {   // air through the gap
      ctx.strokeStyle = '#22e6ff'; ctx.lineWidth = 2
      const len = 14 + 26 * Math.max(open, leak)
      ctx.beginPath(); ctx.moveTo(cx, bot - 4); ctx.lineTo(cx, bot - 4 - len); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(cx - 4, bot - len); ctx.lineTo(cx, bot - 6 - len); ctx.lineTo(cx + 4, bot - len); ctx.stroke()
    }

    // ── flow waveform (right) ──
    const x0 = S + 18, x1 = w - 8, y0 = 16, y1 = h - 26
    const X = (t: number) => x0 + t * (x1 - x0), Y = (v: number) => y1 - v * (y1 - y0)
    ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x1, y1); ctx.stroke()
    const draw = (p: number[], col: string, dash: number[]) => {
      ctx.setLineDash(dash); ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath()
      p.forEach((v, i) => { const x = X(i / 63), y = Y(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y) })
      ctx.stroke(); ctx.setLineDash([])
    }
    draw(REF, 'rgba(74,222,128,.55)', [5, 4])
    draw(g.pulse, color, [])
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(X(ph), y0 - 6); ctx.lineTo(X(ph), y1); ctx.stroke()
    ctx.fillStyle = '#94a3b8'; ctx.font = '9px sans-serif'; ctx.textAlign = 'left'
    ctx.fillText('空気の流れ（1回の振動）', x0, 10)
    ctx.textAlign = 'center'
    ctx.fillText('閉', X(0.12), h - 12); ctx.fillText('開く', X(0.55), h - 12); ctx.fillText('閉じる', X(0.9), h - 12)
  }, 170)
  return <canvas ref={canvas} className="gs-canvas" style={{ height: 170 }} />
}

/** Approximate vowel map from the first two formants. */
function VowelMap({ f1, f2 }: { f1: number; f2: number }) {
  // x: F2 (tongue back → front), y: F1 (mouth closed → open)
  const X = (v: number) => 10 + ((Math.min(2600, Math.max(700, v)) - 700) / 1900) * 180
  const Y = (v: number) => 10 + ((Math.min(950, Math.max(250, v)) - 250) / 700) * 100
  const vowels: [string, number, number][] = [['ア', 800, 1300], ['イ', 300, 2300], ['ウ', 350, 1350], ['エ', 500, 1900], ['オ', 500, 900]]
  return (
    <svg viewBox="0 0 200 128" className="gs-vowel" aria-hidden="true">
      <rect x="4" y="4" width="192" height="112" rx="8" fill="#111827" stroke="#1e293b" />
      {vowels.map(([n, a, b]) => <text key={n} x={X(b)} y={Y(a) + 4} textAnchor="middle" fontSize="11" fill="#64748b">{n}</text>)}
      <circle cx={X(f2)} cy={Y(f1)} r="6" fill="#22e6ff" stroke="#fff" strokeWidth="1.5" />
      <text x="100" y="125" textAnchor="middle" fontSize="7" fill="#64748b">← 舌が奥　　舌が前 →</text>
      <text x="196" y="14" textAnchor="end" fontSize="7" fill="#64748b">口が閉じ気味 ↑</text>
      <text x="196" y="112" textAnchor="end" fontSize="7" fill="#64748b">口が開いている ↓</text>
    </svg>
  )
}

function advice(mode: FoldMode): { cause: string; steps: string[]; goal: string } {
  if (mode === 'pressed') return {
    cause: '声帯を強く押しつけて閉じています。閉じる瞬間が急で、閉じている時間も長め。喉が頑張りすぎて、詰まった硬い声になりやすい状態です。',
    steps: [
      '「ハァ〜」とため息まじりに声を出す（息が先に少し流れてから声になる感覚）。そこから少しずつ息の音を減らしていく',
      'ハミング（口を閉じて「ンー」）で、楽に響く感覚をつかんでから歌詞に移る',
      '音量を2割くらい下げて歌ってみる。大きな声＝押しつけになりやすい',
      'あくびの始まりのように喉の奥を広げて、首や肩の力を抜く',
    ],
    goal: '閉じる速さの値が 0.11〜0.175 の緑のゾーンに入るのが目安です。',
  }
  if (mode === 'breathy') return {
    cause: '声帯が最後まで閉じきらず、すき間から息がもれています。声に芯が出にくく、息もすぐ足りなくなりがちです。',
    steps: [
      'エッジボイス（低い声で「あ゛ー」とギシギシきしませる声）を出し、声帯が閉じる感覚をつかむ。そのまま普通の声へつなげる',
      '「ン」「ング」の鼻歌で、息をもらさずに響かせる',
      '「ア！」と短く歯切れよくスタッカート。閉じてから声を出す感覚を練習',
      '吐く息の量を少し減らす。たくさん吐くほど閉じにくくなります',
    ],
    goal: '閉じる速さの値が 0.175 未満（緑のゾーン）になるのが目安です。',
  }
  return {
    cause: '声帯が軽くしっかり閉じて、効率よく振動しています。楽で芯のある声の状態です。',
    steps: [
      'この感覚を、高い音や大きい声でも保てるか試してみましょう（曲練習で確認できます）',
      '響きを足したいときは「ネイ」「ニャー」で鼻の奥に当てる練習（明るく通る声に）',
    ],
    goal: '高い音を歌ったときも緑のゾーンのままなら理想的です。',
  }
}

export function GlottalSim({ g }: { g: GlottalReport }) {
  const [playing, setPlaying] = useState(true)
  const mode = foldModeOf(g.naq)
  const a = advice(mode)
  const pos = (v: number) => Math.max(3, Math.min(97, ((v - 0.03) / (0.27 - 0.03)) * 100))
  const slow = Math.round(g.f0 * CYCLE_SEC)
  if (!g.reliable) {
    return (
      <div className="gs">
        <div className="vt-sub-title">🔍 声帯シミュレーション（音から逆算）</div>
        <div className="vd-caption">
          この録音では、声帯の動きを確実に推定できませんでした（声帯が閉じている区間が波形から読み取れませんでした）。
          判定がずれるのを避けるため、今回は結果を表示しません。
        </div>
        <ul className="vt-tips">
          <li>💡 「ア」の母音で、同じ高さ・同じ大きさのまま3秒以上まっすぐ伸ばす</li>
          <li>💡 静かな場所で、口から20cmくらい離して歌う（イヤホンのマイクより本体のマイクがおすすめ）</li>
          <li>💡 高すぎる音（目安：約450Hz以上）は避けて、話し声に近い高さで</li>
        </ul>
      </div>
    )
  }
  return (
    <div className="gs">
      <div className="vt-sub-title">🔍 声帯シミュレーション（音から逆算）</div>
      <div className="vd-caption">
        録った声から、喉と口の響きを計算で取り除いて、声帯を通る<b>空気の流れ</b>を推定しました。
        実際は1秒に約{g.f0}回振動しているのを、約{slow}倍のスローで再生しています。
        {g.micFc > 0 && <>（マイクの低音カット 約{g.micFc}Hz を補正して計算）</>}
        {g.micFc >= 150 && <><br />⚠ このマイクは低い音を強くカットしているため、補正しても押しつけ気味の声が「ちょうどいい」寄りに出ることがあります。本体のマイクで、口から20cmほど離して歌うと精度が上がります。</>}
      </div>
      <FoldAnimation g={g} playing={playing} />
      <div className="gs-legend">
        <span><i style={{ background: MODE_COLOR[mode] }} />あなた</span>
        <span><i className="dash" />理想（楽で芯のある声）</span>
        <button className="vt-chip" onClick={() => setPlaying(p => !p)}>{playing ? '⏸ 止める' : '▶ 動かす'}</button>
      </div>

      <div className="qp-row">
        <div className="qp-head"><span>声帯の閉じ方（閉じる速さ NAQ {g.naq}）</span><b style={{ color: MODE_COLOR[mode] }}>{MODE_LABEL[mode]}</b></div>
        <div className="qp-track">
          <span className="qp-zone" style={{ left: 0, width: `${pos(0.11)}%`, background: 'rgba(248,113,113,.3)' }} />
          <span className="qp-zone" style={{ left: `${pos(0.11)}%`, width: `${pos(0.175) - pos(0.11)}%`, background: 'rgba(74,222,128,.35)' }} />
          <span className="qp-zone" style={{ left: `${pos(0.175)}%`, width: `${100 - pos(0.175)}%`, background: 'rgba(250,204,21,.3)' }} />
          <span className="qp-dot" style={{ left: `${pos(g.naq)}%` }} />
        </div>
        <div className="qp-ends"><span>押しつけ</span><span>息もれ</span></div>
      </div>
      <div className="qp-expr">
        <div><span>閉じている時間（参考）</span><b>振動の約{Math.round(g.cq * 100)}%</b></div>
        <div><span>分析した振動</span><b>{g.cycles}回</b></div>
      </div>

      {g.f1 && g.f2 && (
        <div className="gs-mouth">
          <VowelMap f1={g.f1} f2={g.f2} />
          <div className="vd-caption">
            喉〜口の響き（フォルマント F1 {g.f1}Hz・F2 {g.f2}Hz）から推定した<b>口の中の形</b>です。
            点が上にあるほど口の開きが小さく、左にあるほど舌が奥に引けています。「ア」で歌って点が「ア」より上なら、あごをもう少し下げると響きが増します。
          </div>
        </div>
      )}

      <div className="gs-advice">
        <div className="gs-advice-title">🎯 いい声にするには</div>
        <div className="vd-caption">{a.cause}</div>
        <ol>{a.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        <div className="vd-caption">{a.goal} 練習したら、もう一度ロングトーンを「ア」で歌って、点が緑に近づいたか確かめましょう。</div>
      </div>
      <div className="vt-legend">
        ✱ 声門逆フィルタ（IAIF）による推定です。「ア」でまっすぐ伸ばした声で一番正確になります。「イ」「ウ」や、とても高い声（約450Hz以上）、雑音が多い場所では精度が下がります。
      </div>
    </div>
  )
}
