import { QualityReport } from '../utils/voiceQuality'
import { foldModeOf } from '../utils/glottal'

// Illustrated explanations of what the voice-quality numbers mean inside the throat.
// Schematic drawings (not anatomically exact), meant to build intuition.

type FoldState = 'pressed' | 'balanced' | 'breathy'

const STATE_COLOR: Record<FoldState, string> = {
  pressed: '#f87171',
  balanced: '#4ade80',
  breathy: '#facc15',
}

/** Vocal folds seen from above (front of the neck at the top). */
function FoldsSvg({ state }: { state: FoldState }) {
  const c = STATE_COLOR[state]
  // left fold; the right one is mirrored around x=60
  const left = {
    pressed: 'M60,24 C51,52 45,90 42,116 L59,116 C59.6,90 59.8,52 60,24 Z',
    balanced: 'M60,24 C53,52 48,90 46,116 L57.5,116 C58.8,90 59.6,52 60,24 Z',
    breathy: 'M58,24 C50,52 42,90 37,116 L46,116 C49,90 53.5,52 58,24 Z',
  }[state]
  return (
    <svg viewBox="0 0 120 150" className="vd-svg" aria-hidden="true">
      {/* larynx outline */}
      <path d="M60,8 C92,10 108,40 106,80 C104,118 86,140 60,142 C34,140 16,118 14,80 C12,40 28,10 60,8 Z"
        fill="#1e293b" stroke="#334155" strokeWidth="2" />
      <text x="60" y="20" textAnchor="middle" fontSize="8" fill="#64748b">前（のど仏側）</text>
      {/* air through the gap */}
      {state === 'breathy' && (
        <g stroke="#22e6ff" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".9">
          <path d="M60,128 L60,60" /><path d="M55,66 L60,58 L65,66" />
          <path d="M53,124 L56,84" /><path d="M64,124 L67,84" opacity=".6" />
        </g>
      )}
      {/* folds */}
      <path d={left} fill={c} fillOpacity=".85" stroke={c} strokeWidth="1.5" />
      <path d={left} fill={c} fillOpacity=".85" stroke={c} strokeWidth="1.5" transform="translate(120,0) scale(-1,1)" />
      {/* squeeze arrows */}
      {state === 'pressed' && (
        <g stroke="#f87171" strokeWidth="2.5" fill="none" strokeLinecap="round">
          <path d="M18,70 L34,70" /><path d="M29,64 L35,70 L29,76" />
          <path d="M102,70 L86,70" /><path d="M91,64 L85,70 L91,76" />
          <path d="M20,96 L34,96" /><path d="M29,90 L35,96 L29,102" />
          <path d="M100,96 L86,96" /><path d="M91,90 L85,96 L91,102" />
        </g>
      )}
      {/* gentle vibration marks */}
      {state === 'balanced' && (
        <g stroke="#4ade80" strokeWidth="1.5" fill="none" opacity=".8">
          <path d="M36,60 q-4,8 0,16" /><path d="M30,58 q-5,10 0,20" />
          <path d="M84,60 q4,8 0,16" /><path d="M90,58 q5,10 0,20" />
        </g>
      )}
      <text x="60" y="137" textAnchor="middle" fontSize="8" fill="#64748b">後ろ</text>
    </svg>
  )
}

/** Tiny harmonic bar chart: the measured H1–H2 is the height difference of the first two bars. */
function HarmonicBars({ h2: h2db, noise, color, label }: { h2: number; noise?: boolean; color: string; label?: string }) {
  const h = (db: number) => Math.max(2, Math.min(40, 40 + db * 1.4))   // 0 dB = full height
  const bars = [0, h2db, h2db - 6, h2db - 10, h2db - 14]
  return (
    <svg viewBox="0 0 90 56" className="vd-bars" aria-hidden="true">
      {noise && <path d="M2,50 Q10,44 18,49 T34,47 T50,49 T66,46 T88,49 L88,52 L2,52 Z" fill="#94a3b8" opacity=".35" />}
      {bars.map((db, i) => (
        <rect key={i} x={6 + i * 17} y={52 - h(db)} width="10" height={h(db)} rx="2"
          fill={i < 2 ? color : '#475569'} />
      ))}
      <text x="11" y="56" textAnchor="middle" fontSize="6" fill="#94a3b8">1</text>
      <text x="28" y="56" textAnchor="middle" fontSize="6" fill="#94a3b8">2</text>
      {label && <text x="88" y="8" textAnchor="end" fontSize="7" fill="#cbd5e1">{label}</text>}
    </svg>
  )
}

const FOLD_INFO: { state: FoldState; title: string; text: string; h2: number; noise?: boolean }[] = [
  { state: 'pressed', title: '詰まった声（力み）', h2: 6, text: '声帯をぎゅっと押しつけて閉じている。息が通りにくく、硬くて苦しい声に。第2倍音が強くなる。' },
  { state: 'balanced', title: 'ちょうどいい声', h2: -5, text: '声帯が軽くぴったり閉じて、楽に震えている。芯があって響く声。' },
  { state: 'breathy', title: '息もれの声', h2: -18, noise: true, text: '声帯の間にすき間があり、息がもれている。かすれた息っぽい声に。第1倍音だけ強く、雑音が混ざる。' },
]

/** Side view of the neck: the larynx rising on high notes. */
function LarynxSvg({ raised }: { raised: boolean }) {
  const y = raised ? 70 : 92
  return (
    <svg viewBox="0 0 120 150" className="vd-svg" aria-hidden="true">
      {/* head & neck profile (facing right) */}
      <path d="M28,8 C60,4 92,14 96,40 C98,52 104,58 100,64 C96,68 92,70 92,76 L92,140 L44,140 L44,96 C30,90 22,66 22,44 C22,24 22,10 28,8 Z"
        fill="#1e293b" stroke="#334155" strokeWidth="2" />
      <circle cx="80" cy="34" r="3" fill="#94a3b8" />
      {/* resting position */}
      <ellipse cx="92" cy="92" rx="6" ry="8" fill="none" stroke="#475569" strokeDasharray="3 2" />
      {/* larynx */}
      <ellipse cx="92" cy={y} rx="6.5" ry="8.5" fill={raised ? '#f87171' : '#4ade80'} />
      {raised && (
        <g stroke="#f87171" strokeWidth="2.5" fill="none" strokeLinecap="round">
          <path d="M106,98 L106,72" /><path d="M100,78 L106,71 L112,78" />
        </g>
      )}
      <text x="70" y="128" textAnchor="middle" fontSize="9" fill={raised ? '#fca5a5' : '#86efac'}>
        {raised ? '高音で喉仏が上がる' : '喉仏の位置を保つ'}
      </text>
    </svg>
  )
}

/** Mouth shapes for resonance. */
function MouthSvg({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 120 120" className="vd-svg" aria-hidden="true">
      <circle cx="60" cy="58" r="46" fill="#1e293b" stroke="#334155" strokeWidth="2" />
      <circle cx="44" cy="44" r="4" fill="#94a3b8" /><circle cx="76" cy="44" r="4" fill="#94a3b8" />
      {open
        ? <ellipse cx="60" cy="76" rx="10" ry="15" fill="#0b1022" stroke="#4ade80" strokeWidth="2" />
        : <ellipse cx="60" cy="78" rx="20" ry="4" fill="#0b1022" stroke="#facc15" strokeWidth="2" />}
      {open && (
        <g stroke="#22e6ff" strokeWidth="2" fill="none" opacity=".8">
          <path d="M84,64 q8,12 0,24" /><path d="M92,58 q12,18 0,36" /><path d="M100,52 q16,24 0,48" opacity=".6" />
        </g>
      )}
      <text x="60" y="116" textAnchor="middle" fontSize="9" fill={open ? '#86efac' : '#fde68a'}>
        {open ? '縦に開ける → よく響く' : '横に引く → こもりやすい'}
      </text>
    </svg>
  )
}

function foldStateOf(h1h2: number | null): FoldState | null {
  if (h1h2 === null) return null
  return h1h2 < -3 ? 'pressed' : h1h2 > 12 ? 'breathy' : 'balanced'
}

export function VoiceDiagrams({ q }: { q: QualityReport }) {
  // prefer the inverse-filtering estimate when it is reliable
  const mine = q.glottal?.reliable ? foldModeOf(q.glottal.naq) : foldStateOf(q.h1h2)
  const strainHigh = q.pressTrend !== null && q.pressTrend < -5
  const muffled = q.spr !== null && q.spr < -32
  return (
    <div className="vd">
      <div className="vt-sub-title">📖 図で見る：のどの中で起きていること</div>

      <div className="vd-caption">声は、のどの中の<b>声帯</b>（2枚のひだ）が閉じたり開いたりして震えることで出ます。閉じ方で声の質が変わります。</div>
      <div className="vd-folds">
        {FOLD_INFO.map(f => (
          <div key={f.state} className={`vd-card ${mine === f.state ? 'mine' : ''}`} style={mine === f.state ? { borderColor: STATE_COLOR[f.state] } : {}}>
            {mine === f.state && <span className="vd-badge" style={{ background: STATE_COLOR[f.state] }}>あなたの声</span>}
            <div className="vd-card-title" style={{ color: STATE_COLOR[f.state] }}>{f.title}</div>
            <FoldsSvg state={f.state} />
            <HarmonicBars h2={f.h2} noise={f.noise} color={STATE_COLOR[f.state]} />
            <div className="vd-card-text">{f.text}</div>
          </div>
        ))}
      </div>
      {q.h1h2 !== null && (
        <div className="vd-mine">
          <HarmonicBars h2={-q.h1h2} noise={q.hnr !== null && q.hnr < 12} color={mine ? STATE_COLOR[mine] : '#94a3b8'} label="あなたの倍音" />
          <span>棒グラフは声に含まれる倍音（1＝基音、2＝第2倍音…）の強さです。1と2の高さの差（{q.h1h2 > 0 ? '+' : ''}{q.h1h2}dB）で閉じ方を推定しています。</span>
        </div>
      )}

      <details className="vd-more" open={strainHigh}>
        <summary>{strainHigh ? '⚠ ' : ''}高い音で詰まるとき（喉仏の位置）</summary>
        <div className="vd-pair">
          <div className="vd-card"><LarynxSvg raised={false} /></div>
          <div className="vd-card"><LarynxSvg raised /></div>
        </div>
        <div className="vd-caption">
          高い音を出そうとして喉仏ごと持ち上げると、のどが狭くなって声が詰まります。喉仏はなるべく話すときの高さのまま、息の流れで音を上げるのがコツです。
        </div>
        <div className="vd-check">✋ セルフチェック：喉仏に軽く指を当てて、低い音から高い音へ「ウー」とサイレンのように上げてみましょう。指がぐっと大きく上に動いたら、喉が上がっているサインです。</div>
      </details>

      <details className="vd-more" open={muffled}>
        <summary>{muffled ? '⚠ ' : ''}響きが少ない・こもるとき（口の開け方）</summary>
        <div className="vd-pair">
          <div className="vd-card"><MouthSvg open={false} /></div>
          <div className="vd-card"><MouthSvg open /></div>
        </div>
        <div className="vd-caption">
          口を横に引くと、口の中の空間が狭くなって声がこもりがちです。指が縦に2本入るくらい縦に開け、声を顔の前（鼻の下あたり）に当てるイメージで歌うと、よく通る響きになります。
        </div>
        <div className="vd-check">✋ セルフチェック：「ア」を伸ばしながら、口を横に引いた形と縦に開けた形を交互にしてみましょう。縦のほうが声が前に出る感覚があればOKです。</div>
      </details>

      <details className="vd-more">
        <summary>力み・息もれのセルフチェック</summary>
        <div className="vd-check">✋ 力み：鏡の前で高い音を出したとき、首の横の筋肉がくっきり浮き出たり、あごが前に出たりしていないか見てみましょう。</div>
        <div className="vd-check">✋ 息もれ：口の前10cmくらいにティッシュを下げて「アー」と伸ばします。ティッシュが大きく揺れ続けるなら、息がもれています（少し揺れる程度はOK）。</div>
      </details>
    </div>
  )
}
