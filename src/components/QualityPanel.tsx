import { QualityReport, rangeLabel } from '../utils/voiceQuality'
import { VoiceDiagrams } from './VoiceDiagrams'
import { GlottalSim } from './GlottalSim'

/** One horizontal gauge with coloured zones and a marker. */
function Gauge({ value, min, max, zones, left, right }: {
  value: number | null; min: number; max: number
  zones: { to: number; color: string }[]   // ascending upper bounds
  left: string; right: string
}) {
  const pos = (v: number) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))
  let prev = min
  return (
    <div className="qp-gauge">
      <div className="qp-track">
        {zones.map((z, i) => {
          const a = pos(prev), b = pos(Math.min(z.to, max))
          prev = z.to
          return <span key={i} className="qp-zone" style={{ left: `${a}%`, width: `${b - a}%`, background: z.color }} />
        })}
        {value !== null && <span className="qp-dot" style={{ left: `${Math.min(97, Math.max(3, pos(value)))}%` }} />}
      </div>
      <div className="qp-ends"><span>{left}</span><span>{right}</span></div>
    </div>
  )
}

const GOOD = 'rgba(74,222,128,.35)', MID = 'rgba(250,204,21,.3)', BAD = 'rgba(248,113,113,.3)'

function pressLabel(v: number | null) {
  if (v === null) return '—'
  return v < -3 ? '詰まり気味（力み）' : v > 12 ? '息もれ気味' : 'ちょうどいい'
}
function hnrLabel(v: number | null) {
  if (v === null) return '—'
  return v >= 18 ? '澄んでいる' : v >= 10 ? 'ややかすれ' : 'かすれ気味'
}
function sprLabel(v: number | null) {
  if (v === null) return '—'
  return v > -18 ? 'よく響く' : v > -32 ? 'ふつう' : 'こもり気味'
}

export function QualityPanel({ q }: { q: QualityReport }) {
  const on = q.onsets, total = on.hard + on.soft + on.breathy
  return (
    <div className="qp">
      <div className="vt-sub-title">🔬 声の質・表現（目安）</div>

      <div className="qp-row">
        <div className="qp-head"><span>力み ⇔ 息もれ</span><b>{pressLabel(q.h1h2)}</b></div>
        <Gauge value={q.h1h2} min={-12} max={22} left="詰まった声" right="息っぽい声"
          zones={[{ to: -3, color: BAD }, { to: 12, color: GOOD }, { to: 22, color: MID }]} />
      </div>
      <div className="qp-row">
        <div className="qp-head"><span>声の澄み</span><b>{hnrLabel(q.hnr)}</b></div>
        <Gauge value={q.hnr} min={0} max={32} left="かすれ" right="澄んでいる"
          zones={[{ to: 10, color: BAD }, { to: 18, color: MID }, { to: 32, color: GOOD }]} />
      </div>
      <div className="qp-row">
        <div className="qp-head"><span>響き（声の通り）</span><b>{sprLabel(q.spr)}</b></div>
        <Gauge value={q.spr} min={-48} max={-8} left="こもる" right="よく通る"
          zones={[{ to: -32, color: MID }, { to: -18, color: GOOD }, { to: -8, color: GOOD }]} />
      </div>

      {q.byPitch.length >= 2 && (
        <div className="qp-row">
          <div className="qp-head">
            <span>音の高さ別の力み</span>
            <b>{q.pressTrend !== null && q.pressTrend < -5 ? '⚠ 高音で詰まる傾向' : '✓ 大きな差なし'}</b>
          </div>
          {q.byPitch.map(b => (
            <div key={b.label} className="qp-pitch">
              <span className="qp-pitch-lbl">{b.label}<small>{rangeLabel(b.lo, b.hi)}</small></span>
              <Gauge value={b.h1h2} min={-12} max={22} left="" right=""
                zones={[{ to: -3, color: BAD }, { to: 12, color: GOOD }, { to: 22, color: MID }]} />
            </div>
          ))}
        </div>
      )}

      {q.glottal && <GlottalSim g={q.glottal} />}
      <VoiceDiagrams q={q} />

      <div className="qp-expr">
        <div><span>ビブラート</span><b>{
          q.vibrato.notes === 0 ? '長い音なし'
            : q.vibrato.withVibrato === 0 ? `なし（長い音 ${q.vibrato.notes}）`
            : `${q.vibrato.withVibrato}/${q.vibrato.notes} の長い音で ・ 約${q.vibrato.rate}回/秒 ・ ±${q.vibrato.extent}¢`
        }</b></div>
        {!q.sustain && <div><span>強弱の幅</span><b>{q.dynamics !== null ? `${q.dynamics} dB` : '—'}</b></div>}
        {!q.sustain && <div><span>音の出だし</span><b>{total ? `柔らかい ${on.soft} ・ 硬い ${on.hard} ・ 息っぽい ${on.breathy}` : '—'}</b></div>}
      </div>

      <ul className="vt-tips">{q.tips.map((t, i) => <li key={i}>💡 {t}</li>)}</ul>
      <div className="vt-legend">
        ✱ マイクの種類や母音（ア・イ・ウ…）でも数値が変わる目安です。同じ曲・同じ環境で、前の自分と比べるのがおすすめ。
        喉の痛みや声の不調が続くときは、専門家に相談してください。
      </div>
    </div>
  )
}
