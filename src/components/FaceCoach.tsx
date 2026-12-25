import { useEffect, useRef, useState } from 'react'
import { measureFace, analyzeFace, FaceFrame, FaceReport, Pt, LIPS_OUTER, LIPS_INNER, FACE_OVAL } from '../utils/faceAnalysis'

// Camera "mirror" that watches the face while singing and gives posture advice afterwards.
// Video never leaves the device: frames are analysed in the browser and nothing is stored.

const KEY = 'vt-face-on'
const BASE = `${import.meta.env.BASE_URL}mediapipe/`
const DETECT_MS = 66            // ~15 fps leaves CPU for the pitch tracker

type Landmarker = {
  detectForVideo: (v: HTMLVideoElement, ts: number) => {
    faceLandmarks: Pt[][]
    faceBlendshapes?: { categories: { categoryName: string; score: number }[] }[]
  }
  close: () => void
}
let landmarkerPromise: Promise<Landmarker> | null = null

function loadLandmarker(): Promise<Landmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { FaceLandmarker } = await import('@mediapipe/tasks-vision')
      const fileset = { wasmLoaderPath: `${BASE}vision_wasm_internal.js`, wasmBinaryPath: `${BASE}vision_wasm_internal.wasm` }
      const opts = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: `${BASE}face_landmarker.task`, delegate },
        runningMode: 'VIDEO' as const, numFaces: 1, outputFaceBlendshapes: true,
      })
      try { return await FaceLandmarker.createFromOptions(fileset, opts('GPU')) as unknown as Landmarker }
      catch { return await FaceLandmarker.createFromOptions(fileset, opts('CPU')) as unknown as Landmarker }
    })()
    landmarkerPromise.catch(() => { landmarkerPromise = null })
  }
  return landmarkerPromise
}

function drawFace(g: CanvasRenderingContext2D, lm: Pt[], w: number, h: number, color: string) {
  const path = (idx: number[], close = true) => {
    g.beginPath()
    idx.forEach((i, k) => k ? g.lineTo(lm[i].x * w, lm[i].y * h) : g.moveTo(lm[i].x * w, lm[i].y * h))
    if (close) g.closePath()
    g.stroke()
  }
  g.lineWidth = Math.max(1, w / 220)
  g.strokeStyle = 'rgba(148,163,184,.45)'; path(FACE_OVAL)
  g.strokeStyle = color; path(LIPS_OUTER); path(LIPS_INNER)
  // face axis (forehead → chin): shows the head angle
  g.strokeStyle = 'rgba(0,229,255,.7)'
  g.beginPath(); g.moveTo(lm[10].x * w, lm[10].y * h); g.lineTo(lm[152].x * w, lm[152].y * h); g.stroke()
}

type Shot = { url: string; label: string }

export function FaceCoach({ active, getVoice, mouth = true, onFrame }: {
  active: boolean                       // an exercise is running: record and judge
  getVoice: () => number | null         // the sung pitch right now (MIDI), null = silent
  mouth?: boolean                       // false for humming / lip trills
  onFrame?: (f: FaceFrame) => void      // every analysed camera frame
}) {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })
  const [status, setStatus] = useState<'off' | 'loading' | 'ready' | 'error'>('off')
  const [err, setErr] = useState('')
  const [hud, setHud] = useState<{ face: boolean; open: number; tilt: number } | null>(null)
  const [report, setReport] = useState<FaceReport | null | 'none'>(null)
  const [shots, setShots] = useState<Shot[]>([])
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frames = useRef<FaceFrame[]>([])
  const activeRef = useRef(active)
  const voiceRef = useRef(getVoice)
  voiceRef.current = getVoice
  const frameCb = useRef(onFrame)
  frameCb.current = onFrame
  type S = { url: string; m: number; t: number }
  const shotRef = useRef<{ rest?: S; lo?: S; hi?: S; firstVoice?: number }>({})
  const baseTilt = useRef<number[]>([])

  const toggle = () => setOn(v => { try { localStorage.setItem(KEY, v ? '0' : '1') } catch { /* private mode */ } return !v })

  // camera + detection loop
  useEffect(() => {
    if (!on) { setStatus('off'); setHud(null); return }
    let stop = false, raf = 0, stream: MediaStream | null = null
    setStatus('loading'); setErr('')
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
        if (stop) { stream.getTracks().forEach(t => t.stop()); return }
        const v = videoRef.current!
        v.srcObject = stream
        await v.play().catch(() => {})
        const lmk = await loadLandmarker()
        if (stop) return
        setStatus('ready')
        let last = 0, lastUi = 0
        const snap = document.createElement('canvas')
        const loop = () => {
          if (stop) return
          raf = requestAnimationFrame(loop)
          const now = performance.now()
          if (now - last < DETECT_MS || v.readyState < 2 || !v.videoWidth) return
          last = now
          const w = v.videoWidth, h = v.videoHeight
          const res = lmk.detectForVideo(v, now)
          const lm = res.faceLandmarks?.[0]
          const c = canvasRef.current
          const g = c?.getContext('2d')
          if (c && g) {
            if (c.width !== w) { c.width = w; c.height = h }
            g.clearRect(0, 0, w, h)
          }
          if (!lm) { if (now - lastUi > 200) { lastUi = now; setHud({ face: false, open: 0, tilt: 0 }) } return }
          const blend: Record<string, number> = {}
          res.faceBlendshapes?.[0]?.categories.forEach(k => { blend[k.categoryName] = k.score })
          const midi = activeRef.current ? voiceRef.current() : null
          const f = measureFace(lm, blend, w, h, now / 1000, midi)
          frameCb.current?.(f)
          if (g) drawFace(g, lm, w, h, midi !== null ? '#4ade80' : '#f472b6')
          if (activeRef.current) {
            frames.current.push(f)
            // two snapshots to compare: lowest / before singing, and highest / while singing
            const s = shotRef.current
            const take = (m: number): S => {
              snap.width = 240; snap.height = Math.round(240 * h / w)
              const sg = snap.getContext('2d')!
              sg.save(); sg.translate(snap.width, 0); sg.scale(-1, 1)
              sg.drawImage(v, 0, 0, snap.width, snap.height)
              drawFace(sg, lm, snap.width, snap.height, '#4ade80')
              sg.restore()
              return { url: snap.toDataURL('image/jpeg', 0.7), m, t: f.t }
            }
            if (midi === null && s.firstVoice === undefined && (!s.rest || f.t - s.rest.t > 0.5)) s.rest = take(-1)
            if (midi !== null) {
              if (s.firstVoice === undefined) s.firstVoice = f.t
              if (!s.lo || midi <= s.lo.m - 1) s.lo = take(midi)
              if (s.hi ? midi >= s.hi.m + 1 : f.t - s.firstVoice > 1.5) s.hi = take(midi)
            }
          }
          if (baseTilt.current.length < 10) baseTilt.current.push(f.tilt)
          if (now - lastUi > 120) {
            lastUi = now
            const b = baseTilt.current.reduce((a, x) => a + x, 0) / baseTilt.current.length
            setHud({ face: true, open: f.open, tilt: f.tilt - b })
          }
        }
        loop()
      } catch (e) {
        if (stop) return
        setStatus('error')
        setErr(e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
          ? 'カメラを使えません。設定でカメラの使用を許可してください。'
          : 'カメラまたは顔の読み取りを準備できませんでした。通信環境を確認して、もう一度オンにしてください。')
      }
    })()
    return () => {
      stop = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach(t => t.stop())
      if (videoRef.current) videoRef.current.srcObject = null
    }
  }, [on])

  // start / end of an exercise
  useEffect(() => {
    const was = activeRef.current
    activeRef.current = active
    if (active && !was) {
      frames.current = []; shotRef.current = {}; baseTilt.current = []
      setReport(null); setShots([])
    }
    if (!active && was && frames.current.length) {
      const r = analyzeFace(frames.current, { mouth })
      setReport(r ?? 'none')
      const s = shotRef.current
      const a = r?.compare === 'pitch' ? s.lo && { url: s.lo.url, label: '低い音' } : s.rest && { url: s.rest.url, label: '歌う前' }
      const b = s.hi && { url: s.hi.url, label: r?.compare === 'pitch' ? '高い音' : '歌っている間' }
      setShots(r && a && b ? [a, b] : [])
    }
  }, [active, mouth])

  return (
    <div className="fc">
      <button className={`vt-chip ${on ? 'selected' : ''}`} onClick={toggle}>📷 カメラで顔もチェック{on ? '（オン）' : ''}</button>
      {on && (
        <div className="fc-live">
          <div className="fc-video">
            <video ref={videoRef} playsInline muted autoPlay />
            <canvas ref={canvasRef} />
            {status === 'loading' && <div className="fc-cover">準備中…<small>初回は顔の読み取りデータ（約13MB）をダウンロードします</small></div>}
            {status === 'ready' && hud && !hud.face && <div className="fc-cover small">顔が見つかりません<small>顔全体が映るように</small></div>}
          </div>
          <div className="fc-hud">
            {status === 'error' && <div className="kp-error">⚠ {err}</div>}
            {status === 'ready' && hud?.face && <>
              <div className="fc-meter"><span>口の開き</span>
                <div className="lp-bar-track"><div className="lp-bar-fill" style={{ width: `${Math.min(100, hud.open * 300)}%`, background: hud.open < 0.1 ? '#facc15' : '#4ade80' }} /></div>
              </div>
              <div className="fc-meter"><span>あごの角度</span>
                <b style={{ color: Math.abs(hud.tilt) >= 8 ? '#f87171' : '#4ade80' }}>{hud.tilt >= 8 ? `↑ ${Math.round(hud.tilt)}° 上がり` : hud.tilt <= -10 ? `↓ ${Math.round(-hud.tilt)}° 下向き` : '✓ まっすぐ'}</b>
              </div>
            </>}
            {status !== 'error' && <div className="fc-note">スマホを顔の正面・目の高さに立てて、顔全体が映るように。映像は保存・送信されません。</div>}
          </div>
        </div>
      )}
      {report === 'none' && !active && <div className="fc-note">📷 顔が十分に映っていなかったため、顔のチェックはできませんでした。</div>}
      {report && report !== 'none' && !active && <FaceReportCard r={report} shots={shots} />}
    </div>
  )
}

function FaceReportCard({ r, shots }: { r: FaceReport; shots: Shot[] }) {
  const cmp = r.compare === 'pitch' ? '低い音 → 高い音' : '歌う前 → 歌っている間'
  const mouthLabel = r.mouth && { closed: 'ほぼ閉じている', small: '小さめ', spread: '横に引いている', good: 'よく開いている' }[r.mouth.verdict]
  return (
    <div className="fc-report">
      <div className="vt-sub-title">📷 顔のチェック（目安）</div>
      {shots.length === 2 && (
        <div className="fc-shots">
          {shots.map(s => <figure key={s.label}><img src={s.url} alt={s.label} /><figcaption>{s.label}</figcaption></figure>)}
        </div>
      )}
      <div className="fc-rows">
        {r.mouth && <div><span>口の開き</span><b style={{ color: r.mouth.verdict === 'good' ? '#4ade80' : '#facc15' }}>{mouthLabel}</b></div>}
        {r.chin !== null && <div><span>あごの角度（{cmp}）</span><b style={{ color: r.chin >= 8 || r.chin <= -10 ? '#f87171' : '#4ade80' }}>{r.chin > 0 ? '+' : ''}{Math.round(r.chin)}°</b></div>}
        {r.forward !== null && <div><span>頭の前後（{cmp}）</span><b style={{ color: r.forward >= 7 ? '#f87171' : '#4ade80' }}>{r.forward >= 7 ? `前に出る（${Math.round(r.forward)}%）` : r.forward <= -7 ? '後ろに引く' : '安定'}</b></div>}
        <div><span>眉・顔の力み</span><b style={{ color: (r.brow ?? 0) >= 0.2 || r.browLevel >= 0.55 || (r.squint ?? 0) >= 0.25 ? '#f87171' : '#4ade80' }}>{(r.brow ?? 0) >= 0.2 || r.browLevel >= 0.55 ? '眉に力' : (r.squint ?? 0) >= 0.25 ? '目元をしかめる' : 'ゆるんでいる'}</b></div>
        {r.asym !== null && <div><span>口の左右差</span><b style={{ color: Math.abs(r.asym) >= 0.12 ? '#facc15' : '#4ade80' }}>{Math.abs(r.asym) >= 0.12 ? `鏡で見て${r.asym > 0 ? '右' : '左'}が狭い` : 'ほぼ均等'}</b></div>}
      </div>
      <ul className="vt-tips">
        {r.tips.map((t, i) => <li key={i}>💡 {t}</li>)}
        {r.good.map((t, i) => <li key={`g${i}`}>✓ {t}</li>)}
      </ul>
      <div className="vt-legend">✱ カメラの角度や明るさで数値は変わります。スマホを動かさず、毎回同じ位置で比べるのがおすすめ。喉仏やお腹の動きはカメラでは見えないので、指で触るセルフチェックと組み合わせてください。</div>
    </div>
  )
}
