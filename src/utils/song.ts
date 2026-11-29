import { VoiceRange } from './vocalExercises'

// ─── Song model ──────────────────────────────────────────────────────────────

export interface SongNote {
  midi: number
  start: number    // beats from the song start
  len: number      // beats
  lyric?: string
}

export interface Song {
  id: string
  title: string
  bpm: number
  beatsPerBar: number
  text: string             // melody in ドレミ notation (source of truth for editing)
  lyrics: string
  sample?: boolean
  category?: 'classic' | 'folk'
  note?: string            // short description shown in the list
  history?: { date: string; score: number; from: number; to: number }[]
}

// ─── ドレミ notation ─────────────────────────────────────────────────────────
//   ド レ ミ ファ ソ ラ シ  (or C D E F G A B / do re mi …)
//   #/♯ = sharp, b/♭ = flat       ↑ / ↓ = one octave up / down (ド = C4)
//   number = beats (default 1):  ド2  ド0.5  ド1.5      ー = +1 beat:  ドー
//   休 / R = rest (same length rules)    | = bar line (ignored)

const NAME_TO_PC: Record<string, number> = {
  'ド': 0, 'レ': 2, 'ミ': 4, 'ファ': 5, 'ソ': 7, 'ラ': 9, 'シ': 11,
  do: 0, re: 2, mi: 4, fa: 5, so: 7, sol: 7, la: 9, si: 11, ti: 11,
  c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11,
}
const PC_TO_NAME = ['ド', 'ド#', 'レ', 'レ#', 'ミ', 'ファ', 'ファ#', 'ソ', 'ソ#', 'ラ', 'ラ#', 'シ']

const TOKEN = /^([↑↓^]*)(ファ|ド|レ|ミ|ソ|ラ|シ|sol|do|re|mi|fa|so|la|si|ti|[a-g]|休|r)([#♯b♭]?)([↑↓^]*)(\d+(?:\.\d+)?)?(ー*)$/i

export interface ParseResult { notes: SongNote[]; errors: string[]; totalBeats: number }

export function parseMelody(text: string, lyrics = ''): ParseResult {
  const notes: SongNote[] = []
  const errors: string[] = []
  let t = 0
  const tokens = text.replace(/[|｜]/g, ' ').replace(/　/g, ' ').split(/\s+/).filter(Boolean)
  for (const tok of tokens) {
    const m = TOKEN.exec(tok)
    if (!m) { errors.push(tok); continue }
    const [, pre, name, acc, post, num, bars] = m
    const len = (num ? parseFloat(num) : 1) + bars.length
    if (!(len > 0)) { errors.push(tok); continue }
    const lname = name.toLowerCase()
    if (lname === '休' || lname === 'r') { t += len; continue }
    const marks = pre + post
    const oct = (marks.match(/[↑^]/g)?.length ?? 0) - (marks.match(/↓/g)?.length ?? 0)
    let pc = NAME_TO_PC[name] ?? NAME_TO_PC[lname]
    if (acc === '#' || acc === '♯') pc += 1
    if (acc === 'b' || acc === '♭') pc -= 1
    notes.push({ midi: 60 + pc + oct * 12, start: t, len })
    t += len
  }
  const syl = splitLyrics(lyrics)
  notes.forEach((n, i) => { if (syl[i]) n.lyric = syl[i] })
  return { notes, errors, totalBeats: t }
}

const SMALL_KANA = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/

/** Space-separated syllables, or (no spaces) one kana mora per note. */
export function splitLyrics(lyrics: string): string[] {
  const s = lyrics.trim()
  if (!s) return []
  if (/\s/.test(s)) return s.split(/\s+/)
  const out: string[] = []
  for (const ch of s) {
    if (SMALL_KANA.test(ch) && out.length) out[out.length - 1] += ch
    else out.push(ch)
  }
  return out
}

function fmtLen(len: number): string {
  const r = Math.max(0.25, Math.round(len * 4) / 4)
  return r === 1 ? '' : String(r)
}

/** Notes → ドレミ notation, with rests and bar lines (times snapped to a 1/4-beat grid so nothing drifts). */
export function toMelodyText(notes: SongNote[], beatsPerBar: number): string {
  const q = (x: number) => Math.round(x * 4) / 4
  const sorted = [...notes].sort((a, b) => a.start - b.start)
  const out: string[] = []
  let t = 0
  let bar = 0
  const barCheck = (at: number) => {
    const b = Math.floor(at / beatsPerBar + 1e-6)
    if (b > bar && out.length) out.push('|')
    bar = Math.max(bar, b)
  }
  sorted.forEach((n, i) => {
    const s = Math.max(t, q(n.start))
    const nextStart = i + 1 < sorted.length ? q(sorted[i + 1].start) : Infinity
    const e = Math.min(Math.max(q(n.start + n.len), s + 0.25), Math.max(nextStart, s + 0.25))
    if (s - t >= 0.25) { barCheck(t); out.push('休' + fmtLen(s - t)) }
    barCheck(s)
    const oct = Math.floor(n.midi / 12) - 5
    const mark = oct > 0 ? '↑'.repeat(oct) : '↓'.repeat(-oct)
    out.push(mark + PC_TO_NAME[((n.midi % 12) + 12) % 12] + fmtLen(e - s))
    t = e
  })
  return out.join(' ')
}

// ─── Key fitting ─────────────────────────────────────────────────────────────

/** Transpose (semitones) that puts the song's range in the middle of the singer's. */
export function autoTranspose(notes: SongNote[], range: VoiceRange): number {
  if (!notes.length) return 0
  const lo = Math.min(...notes.map(n => n.midi)), hi = Math.max(...notes.map(n => n.midi))
  const t = Math.round((range.lo + range.hi) / 2 - (lo + hi) / 2)
  return Math.max(-24, Math.min(24, t))
}

// ─── Standard MIDI file import ───────────────────────────────────────────────

export interface MidiTrackCandidate {
  name: string
  notes: SongNote[]        // already reduced to a single melody line
  avgMidi: number
}

export interface MidiImport {
  bpm: number
  beatsPerBar: number
  tracks: MidiTrackCandidate[]
  guess: number            // index of the track that most likely holds the melody
}

export function parseMidi(buf: ArrayBuffer): MidiImport {
  const v = new DataView(buf)
  let p = 0
  const str = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(v.getUint8(p + i)); return s }
  if (str(4) !== 'MThd') throw new Error('MIDIファイルではありません')
  const hdrLen = v.getUint32(4)
  const ntrks = v.getUint16(10)
  const division = v.getUint16(12)
  if (division & 0x8000) throw new Error('この形式のMIDI（SMPTE）には対応していません')
  const ppq = division
  p = 8 + hdrLen

  let tempo = 500000
  let tempoSet = false
  let tsSet = false
  let tsNum = 4, tsDen = 4
  type Raw = { midi: number; on: number; off: number }
  const groups = new Map<string, { name: string; notes: Raw[] }>()

  for (let tr = 0; tr < ntrks && p < v.byteLength; tr++) {
    if (str(4) !== 'MTrk') break
    const len = v.getUint32(p + 4)
    p += 8
    const end = p + len
    let tick = 0
    let status = 0
    let trackName = `トラック ${tr + 1}`
    const open = new Map<number, { tick: number; ch: number }[]>()
    const readVar = () => { let x = 0, b; do { b = v.getUint8(p++); x = (x << 7) | (b & 0x7f) } while (b & 0x80); return x }

    while (p < end) {
      tick += readVar()
      let b = v.getUint8(p)
      if (b & 0x80) { status = b; p++ } else b = status
      const type = status & 0xf0
      const ch = status & 0x0f
      if (status === 0xff) {
        const meta = v.getUint8(p++)
        const l = readVar()
        if (meta === 0x51 && !tempoSet) { tempo = (v.getUint8(p) << 16) | (v.getUint8(p + 1) << 8) | v.getUint8(p + 2); tempoSet = true }
        if (meta === 0x58 && !tsSet) { tsNum = v.getUint8(p) || 4; tsDen = Math.pow(2, v.getUint8(p + 1)); tsSet = true }
        if (meta === 0x03 && l > 0) {
          const bytes = new Uint8Array(buf, p, l)
          try { trackName = new TextDecoder('shift_jis').decode(bytes).trim() || trackName } catch { /* keep default */ }
        }
        p += l
      } else if (status === 0xf0 || status === 0xf7) {
        p += readVar()
      } else if (type === 0x90 || type === 0x80) {
        const note = v.getUint8(p++), vel = v.getUint8(p++)
        const key = ch * 128 + note
        if (type === 0x90 && vel > 0) {
          if (!open.has(key)) open.set(key, [])
          open.get(key)!.push({ tick, ch })
        } else {
          const st = open.get(key)?.shift()
          if (st && ch !== 9) {
            const gk = `${tr}:${ch}`
            if (!groups.has(gk)) groups.set(gk, { name: trackName, notes: [] })
            const g = groups.get(gk)!
            g.name = trackName
            g.notes.push({ midi: note, on: st.tick, off: tick })
          }
        }
      } else if (type === 0xc0 || type === 0xd0) {
        p += 1
      } else {
        p += 2
      }
    }
    p = end
  }

  // Beat unit: quarter notes normally; for 3/8, 9/8… count eighth notes so bars stay whole
  let beatsPerBar = tsNum * 4 / tsDen
  let unitScale = 1
  if (!Number.isInteger(beatsPerBar)) { unitScale = tsDen / 4; beatsPerBar = tsNum }

  const tracks: MidiTrackCandidate[] = []
  for (const [, g] of groups) {
    if (g.notes.length < 4) continue
    // Skyline: keep the highest note at each onset, cut notes when the next one starts
    const minLen = 0.15 * ppq / unitScale   // grace notes, trill fragments
    const sorted = g.notes.filter(n => n.off - n.on >= minLen).sort((a, b) => a.on - b.on || b.midi - a.midi)
    const mono: Raw[] = []
    for (const n of sorted) {
      const last = mono[mono.length - 1]
      if (last && n.on === last.on) continue
      if (last && last.off > n.on) {
        // A lower note starting under a held melody note is accompaniment: keep the melody
        if (n.midi < last.midi && last.off - n.on > ppq / 4) continue
        last.off = n.on
      }
      mono.push({ ...n })
    }
    const notes = mono
      .map(n => ({ midi: n.midi, start: n.on / ppq * unitScale, len: (n.off - n.on) / ppq * unitScale }))
      .filter(n => n.len >= 0.15)   // drop grace notes and trill fragments
    if (notes.length < 4) continue
    // Keep bar alignment but drop leading empty bars
    const shift = Math.floor(notes[0].start / beatsPerBar) * beatsPerBar
    notes.forEach(n => { n.start = Math.round((n.start - shift) * 16) / 16; n.len = Math.round(n.len * 16) / 16 || 1 / 16 })
    const sameName = tracks.filter(t => t.name.startsWith(g.name)).length
    tracks.push({
      name: sameName ? `${g.name} (${sameName + 1})` : g.name,
      notes,
      avgMidi: notes.reduce((a, n) => a + n.midi, 0) / notes.length,
    })
  }
  if (!tracks.length) throw new Error('メロディが見つかりませんでした')

  // Melody guess: a busy track in the singing range, preferring higher lines
  const score = (t: MidiTrackCandidate) =>
    Math.min(t.notes.length, 200) * (t.avgMidi >= 55 && t.avgMidi <= 84 ? 1 : 0.3) + t.avgMidi
  const guess = tracks.reduce((best, t, i) => score(t) > score(tracks[best]) ? i : best, 0)
  return { bpm: Math.round(60000000 / tempo * unitScale), beatsPerBar, tracks, guess }
}

// ─── Library (localStorage) ──────────────────────────────────────────────────

// All samples are public domain (composers died long ago; folk / traditional songs).
// Only lyrics that are themselves public domain are included.
export const SAMPLE_SONGS: Song[] = [
  // ── Classical ──
  {
    id: 'sample-joy', sample: true, category: 'classic', bpm: 104, beatsPerBar: 4,
    title: '交響曲第9番 第4楽章「歓喜の歌」（ベートーヴェン）',
    note: '順次進行が中心。最初の1曲におすすめ',
    text: 'ミ ミ ファ ソ | ソ ファ ミ レ | ド ド レ ミ | ミ1.5 レ0.5 レ2 | ミ ミ ファ ソ | ソ ファ ミ レ | ド ド レ ミ | レ1.5 ド0.5 ド2 | レ レ ミ ド | レ ミ0.5 ファ0.5 ミ ド | レ ミ0.5 ファ0.5 ミ レ | ド レ ↓ソ2 | ミ ミ ファ ソ | ソ ファ ミ レ | ド ド レ ミ | レ1.5 ド0.5 ド2',
    lyrics: '',
  },
  {
    id: 'sample-fate', sample: true, category: 'classic', bpm: 108, beatsPerBar: 2,
    title: '交響曲第5番「運命」第1楽章（ベートーヴェン）',
    note: '「ジャジャジャジャーン」。長い音をまっすぐ保つ練習に',
    text: '休0.5 ソ0.5 ソ0.5 ソ0.5 | ミb4 | 休0.5 ファ0.5 ファ0.5 ファ0.5 | レ6',
    lyrics: '',
  },
  {
    id: 'sample-elise', sample: true, category: 'classic', bpm: 130, beatsPerBar: 3,
    title: 'エリーゼのために（ベートーヴェン）',
    note: '主題→中間部→主題（23小節）。半音で細かい音程を（楽譜: Mutopia Project）',
    text: '休2 ↑ミ0.5 ↑レ#0.5 | ↑ミ0.5 ↑レ#0.5 ↑ミ0.5 シ0.5 ↑レ0.5 ↑ド0.5 | ラ 休0.5 ド0.5 ミ0.5 ラ0.5 | シ 休0.5 ミ0.5 ソ#0.5 シ0.5 | ↑ド 休0.5 ミ0.5 ↑ミ0.5 ↑レ#0.5 | ↑ミ0.5 ↑レ#0.5 ↑ミ0.5 シ0.5 ↑レ0.5 ↑ド0.5 | ラ 休0.5 ド0.5 ミ0.5 ラ0.5 | シ 休0.5 ミ0.5 ↑ド0.5 シ0.5 | ラ | 休0.5 シ0.5 ↑ド0.5 ↑レ0.5 ↑ミ1.5 | ソ0.5 ↑ファ0.5 ↑ミ0.5 ↑レ1.5 | ファ0.5 ↑ミ0.5 ↑レ0.5 ↑ド1.5 | ミ0.5 ↑レ0.5 ↑ド0.5 シ | 休0.5 ミ0.5 ↑ミ0.5 休 ↑ミ0.5 | ↑↑ミ0.5 休 ↑レ#0.5 ↑ミ | 休0.5 ↑レ#0.5 ↑ミ0.5 ↑レ#0.5 ↑ミ0.5 ↑レ#0.5 | ↑ミ0.5 シ0.5 ↑レ0.5 ↑ド0.5 ラ | 休0.5 ド0.5 ミ0.5 ラ0.5 シ | 休0.5 ミ0.5 ソ#0.5 シ0.5 ↑ド | 休0.5 ミ0.5 ↑ミ0.5 ↑レ#0.5 ↑ミ0.5 ↑レ#0.5 | ↑ミ0.5 シ0.5 ↑レ0.5 ↑ド0.5 ラ | 休0.5 ド0.5 ミ0.5 ラ0.5 シ | 休0.5 ミ0.5 ↑ド0.5 シ0.5 ラ3',
    lyrics: '',
  },
  {
    id: 'sample-nachtmusik', sample: true, category: 'classic', bpm: 132, beatsPerBar: 4,
    title: 'アイネ・クライネ・ナハトムジーク 第1楽章（モーツァルト）',
    note: '第1主題からなめらかな経過句まで（18小節）（楽譜: Mutopia Project）',
    text: '↑ソ 休0.5 ↑レ0.5 ↑ソ 休0.5 ↑レ0.5 | ↑ソ0.5 ↑レ0.5 ↑ソ0.5 ↑シ0.5 ↑↑レ 休 | ↑↑ド 休0.5 ↑ラ0.5 ↑↑ド 休0.5 ↑ラ0.5 | ↑↑ド0.5 ↑ラ0.5 ↑ファ#0.5 ↑ラ0.5 ↑レ 休 | ↑ソ0.5 休0.5 ↑ソ1.5 ↑シ0.5 ↑ラ0.5 ↑ソ0.5 | 休0.5 ↑ファ#0.5 ↑ファ#1.5 ↑ラ0.5 ↑↑ド0.5 ↑ファ#0.5 | ↑ラ0.5 ↑ソ0.5 ↑ソ1.5 ↑シ0.5 ↑ラ0.5 ↑ソ0.5 | 休0.5 ↑ファ#0.5 ↑ファ#1.5 ↑ラ0.5 ↑↑ド0.5 ↑ファ#0.5 | ↑ソ0.5 ↑ソ0.5 ↑ファ#0.5 ↑ミ0.25 ↑ファ#0.25 ↑ソ0.5 ↑ソ0.5 ↑ラ0.5 ↑ソ0.25 ↑ラ0.25 | ↑シ0.5 ↑シ0.5 ↑↑ド0.5 ↑シ0.25 ↑↑ド0.25 ↑↑レ 休 | ↑レ2 ↑ミ2 | ↑レ0.5 休0.5 ↑ド1.5 休0.5 シ1.5 | 休0.5 ラ ソ0.5 ファ#0.5 ミ0.5 ファ#0.5 | ソ0.5 休0.5 ラ0.5 休0.5 シ0.5 休1.5 | ↑レ2 ↑ミ2 | ↑レ0.5 ↑ド0.5 ↑ド0.5 ↑ド0.5 ↑ド0.5 シ0.5 シ0.5 シ0.5 | シ0.5 ラ0.5 ラ0.5 ラ0.5 ソ0.5 ファ#0.5 ミ0.5 ファ#0.5 | ソ4',
    lyrics: '',
  },
  {
    id: 'sample-mozart40', sample: true, category: 'classic', bpm: 110, beatsPerBar: 4,
    title: '交響曲第40番 第1楽章（モーツァルト）',
    note: '半音の動きと6度の跳躍',
    text: '休3 ↑ミb0.5 ↑レ0.5 | ↑レ ↑ミb0.5 ↑レ0.5 ↑レ ↑ミb0.5 ↑レ0.5 | ↑レ ↑シb 休 ↑シb0.5 ↑ラ0.5 | ↑ソ ↑ソ0.5 ↑ファ0.5 ↑ミb ↑ミb0.5 ↑レ0.5 | ↑ド ↑ド 休2',
    lyrics: '',
  },
  {
    id: 'sample-turkish', sample: true, category: 'classic', bpm: 90, beatsPerBar: 2,
    title: 'トルコ行進曲（モーツァルト）',
    note: 'テーマ全体（25小節）。細かい音符はテンポを落として（楽譜: Mutopia Project）',
    text: '休 シ0.25 ラ0.25 ソ#0.25 ラ0.25 | ↑ド0.5 休0.5 ↑レ0.25 ↑ド0.25 シ0.25 ↑ド0.25 | ↑ミ0.5 休0.5 ↑ファ0.25 ↑ミ0.25 ↑レ#0.25 ↑ミ0.25 | ↑シ0.25 ↑ラ0.25 ↑ソ#0.25 ↑ラ0.25 ↑シ0.25 ↑ラ0.25 ↑ソ#0.25 ↑ラ0.25 | ↑↑ド ↑ラ0.5 ↑↑ド0.5 | ↑シ0.5 ↑ラ0.5 ↑ソ0.5 ↑ラ0.5 | ↑シ0.5 ↑ラ0.5 ↑ソ0.5 ↑ラ0.5 | ↑シ0.5 ↑ラ0.5 ↑ソ0.5 ↑ファ#0.5 | ↑ミ ↑ミ0.5 ↑ファ0.5 | ↑ソ0.5 ↑ソ0.5 ↑ラ0.25 ↑ソ0.25 ↑ファ0.25 ↑ミ0.25 | ↑レ ↑ミ0.5 ↑ファ0.5 | ↑ソ0.5 ↑ソ0.5 ↑ラ0.25 ↑ソ0.25 ↑ファ0.25 ↑ミ0.25 | ↑レ ↑ド0.5 ↑レ0.5 | ↑ミ0.5 ↑ミ0.5 ↑ファ0.25 ↑ミ0.25 ↑レ0.25 ↑ド0.25 | シ ↑ド0.5 ↑レ0.5 | ↑ミ0.5 ↑ミ0.5 ↑ファ0.25 ↑ミ0.25 ↑レ0.25 ↑ド0.25 | シ シ0.25 ラ0.25 ソ#0.25 ラ0.25 | ↑ド0.5 休0.5 ↑レ0.25 ↑ド0.25 シ0.25 ↑ド0.25 | ↑ミ0.5 休0.5 ↑ファ0.25 ↑ミ0.25 ↑レ#0.25 ↑ミ0.25 | ↑シ0.25 ↑ラ0.25 ↑ソ#0.25 ↑ラ0.25 ↑シ0.25 ↑ラ0.25 ↑ソ#0.25 ↑ラ0.25 | ↑↑ド0.5 休0.5 ↑ラ0.5 ↑シ0.5 | ↑↑ド0.5 ↑シ0.5 ↑ラ0.5 ↑ソ#0.5 | ↑ラ0.5 ↑ミ0.5 ↑ファ0.5 ↑レ0.5 | ↑ド シ | ラ2',
    lyrics: '',
  },
  {
    id: 'sample-newworld', sample: true, category: 'classic', bpm: 52, beatsPerBar: 4,
    title: '交響曲第9番「新世界より」第2楽章（ドヴォルザーク）',
    note: '「家路」の主題全体（12小節・原調）（楽譜: Mutopia Project）',
    text: 'ファ0.75 ソ#0.25 ソ# ファ0.75 レ#0.25 ド# | レ#0.75 ファ0.25 ソ#0.75 ファ0.25 レ#2 | ファ0.75 ソ#0.25 ソ# ファ0.75 レ#0.25 ド# | レ#0.5 ファ0.5 レ#0.75 ド#0.25 ド#2 | ラ#0.75 ↑ド#0.25 ↑ド# ↑ド0.5 ソ#0.5 ラ# | ラ#0.5 ↑ド#0.5 ↑ド0.5 ソ#0.5 ラ#2 | ラ#0.75 ↑ド#0.25 ↑ド# ↑ド0.5 ソ#0.5 ラ# | ラ#0.5 ↑ド#0.5 ↑ド0.5 ソ#0.5 ラ#2 | ファ0.75 ソ#0.25 ソ# ファ0.5 レ#0.5 ド# | レ#0.75 ファ0.25 ソ#0.75 ファ0.25 レ#2 | ファ0.75 ソ#0.25 ソ# ↑ド#0.75 ↑レ#0.25 ↑ファ | ↑レ#0.75 ↑ド#0.25 ↑レ#0.5 ラ#0.5 ↑ド#2',
    lyrics: '',
  },
  {
    id: 'sample-beethoven7-2', sample: true, category: 'classic', bpm: 76, beatsPerBar: 2,
    title: '交響曲第7番 第2楽章（ベートーヴェン）',
    note: '同音連打の主題と、歌うような対旋律（48小節）（楽譜: Mutopia Project）',
    text: '↓ミ ↓ミ0.5 ↓ミ0.5 | ↓ミ ↓ミ | ↓ミ ↓ミ0.5 ↓ミ0.5 | ↓ミ ↓ミ | ↓ミ ↓ミ0.5 ↓ファ#0.5 | ↓ソ ↓ソ | ↓ソ ↓ソ0.5 ↓ソ0.5 | ↓ソ 休 | ↓ソ ↓ソ0.5 ↓ラ0.5 | ↓シ ↓シ | ↓ファ# ↓ファ#0.5 ↓ソ#0.5 | ↓ラ ↓ラ | ↓ミ ↓ミ0.5 ↓ミ0.5 | ↓ミ ↓ミ | ↓ミ ↓ファ#0.5 ↓ソ#0.5 | ↓ラ 休 | ↓ソ ↓ソ0.5 ↓ラ0.5 | ↓シ ↓シ | ↓ファ# ↓ファ#0.5 ↓ソ#0.5 | ↓ラ ↓ラ | ↓ミ ↓ミ0.5 ↓ミ0.5 | ↓ミ ↓ミ | ↓ミ ↓ファ#0.5 ↓ソ#0.5 | ↓ラ 休 | ド2 | ↓シ2 | レ1.5 ド0.25 ↓シ0.25 | ↓シ0.5 ド0.5 ド | ド1.5 ド0.25 レ0.25 | レ#0.5 ミ0.5 ミ0.5 ミ0.5 | ファ1.5 ミ0.25 レ0.25 | レ0.5 ミ0.5 ミ | ミ2 | レ#2 | レ0.5 ↓シ0.25 ド#0.25 レ0.5 ミ0.25 レ0.25 | レ0.5 ド#0.5 ド | ド2 | ↓シ ド | レ1.5 ド0.25 ↓シ0.25 | ↓ラ0.5 ↓ラ0.25 ↓シ0.25 ド0.5 ド0.25 レ0.25 | ミ2 | レ#2 | レ0.5 ↓シ0.25 ド#0.25 レ0.5 ミ0.25 レ0.25 | レ0.5 ド#0.5 ド | ド2 | ↓シ ド | レ1.5 ド0.25 ↓シ0.25 | ↓ラ 休1',
    lyrics: '',
  },
  {
    id: 'sample-beethoven7-1', sample: true, category: 'classic', bpm: 150, beatsPerBar: 3,
    title: '交響曲第7番 第1楽章（ベートーヴェン）',
    note: '「タッ・タ・タ」の付点リズムで弾む主題（17小節）（楽譜: Mutopia Project）',
    text: '↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 | ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 | ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 | ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 ↑↑ミ0.75 ↑↑ミ0.25 ↑↑ミ0.5 | ↑↑ミ2.25 ↑↑レ0.25 ↑↑ド#0.5 | ↑↑レ2.25 ↑ファ#0.25 ↑ソ#0.5 | ↑ラ ↑ラ0.5 ↑ラ0.75 ↑シ0.25 ↑↑ド#0.5 | ↑↑ド#0.5 ↑シ1.75 ↑↑ド#0.25 ↑↑レ0.5 | ↑↑ミ2.25 ↑↑レ0.25 ↑↑ド#0.5 | ↑↑レ2.25 ↑ファ#0.25 ↑ソ#0.5 | ↑ラ ↑ラ0.5 ↑ラ0.5 ↑↑ド#0.5 ↑シ0.5 | ↑ラ 休1.5 ↑ラ0.5 | ↑ラ ↑ラ0.5 ↑ラ0.75 ↑↑レ0.25 ↑↑ファ#0.5 | ↑↑ファ#0.5 ↑↑ミ0.5 ↑↑ド#0.5 ↑ラ 休3 | ↑ラ0.5 | ↑ラ0.75 ↑↑レ0.25 ↑ラ0.5 ↑ラ0.75 ↑↑レ0.25 ↑↑ファ#0.5 | ↑↑ファ#0.5 ↑↑ミ0.5 ↑↑ド#0.5 ↑ラ1.5',
    lyrics: '',
  },
  {
    id: 'sample-minuet', sample: true, category: 'classic', bpm: 110, beatsPerBar: 3,
    title: 'メヌエット ト長調（ペツォールト／伝バッハ）',
    note: '音階と跳躍がバランスよく入った定番曲',
    text: '↑レ ソ0.5 ラ0.5 シ0.5 ↑ド0.5 | ↑レ ソ ソ | ↑ミ ↑ド0.5 ↑レ0.5 ↑ミ0.5 ↑ファ#0.5 | ↑ソ ソ ソ | ↑ド ↑レ0.5 ↑ド0.5 シ0.5 ラ0.5 | シ ↑ド0.5 シ0.5 ラ0.5 ソ0.5 | ファ# ソ0.5 ラ0.5 シ0.5 ソ0.5 | ラ3 | ↑レ ソ0.5 ラ0.5 シ0.5 ↑ド0.5 | ↑レ ソ ソ | ↑ミ ↑ド0.5 ↑レ0.5 ↑ミ0.5 ↑ファ#0.5 | ↑ソ ソ ソ | ↑ド ↑レ0.5 ↑ド0.5 シ0.5 ラ0.5 | シ ↑ド0.5 シ0.5 ラ0.5 ソ0.5 | ラ シ0.5 ラ0.5 ソ0.5 ファ#0.5 | ソ3',
    lyrics: '',
  },
  {
    id: 'sample-morning', sample: true, category: 'classic', bpm: 150, beatsPerBar: 6,
    title: '組曲「ペール・ギュント」より「朝」（グリーグ）',
    note: 'ソミレドレミ…の流れるような旋律',
    text: 'ソ2 ミ1 レ2 ド1 | レ2 ミ1 ソ2 ミ1 | レ2 ド1 レ1 ミ1 レ1 | ミ2 ソ1 ミ2 ソ1 | ラ2 ミ1 ラ2 ソ1 | ミ2 レ1 ド3',
    lyrics: '',
  },
  {
    id: 'sample-canon', sample: true, category: 'classic', bpm: 66, beatsPerBar: 4,
    title: 'カノン（パッヘルベル）',
    note: '長い音の旋律＋8分音符の変奏（楽譜: Mutopia Project）',
    text: '↑ファ#2 ↑ミ2 | ↑レ2 ↑ド#2 | シ2 ラ2 | シ2 ↑ド#2 | ↑レ2 ↑ド#2 | シ2 ラ2 | ソ2 ファ#2 | ソ2 ミ2 | ↑レ0.5 ↑ド#0.5 ↑レ0.5 レ0.5 ド#0.5 ラ0.5 ミ0.5 ファ#0.5 | レ0.5 ↑レ0.5 ↑ド#0.5 シ0.5 ↑ド#0.5 ファ#0.5 ラ0.5 シ0.5 | ソ0.5 ファ#0.5 ミ0.5 ソ0.5 ファ#0.5 ミ0.5 レ0.5 ↑ド#0.5 | シ0.5 ラ0.5 ソ0.5 ファ#0.5 ミ0.5 ソ0.5 ファ#0.5 ミ0.5 | レ4',
    lyrics: '',
  },
  {
    id: 'sample-jesu', sample: true, category: 'classic', bpm: 150, beatsPerBar: 9,
    title: '主よ、人の望みの喜びよ（バッハ）',
    note: '3連の流れるような旋律。音の粒をそろえる',
    text: 'ソ ラ シ ↑レ ↑ド ↑ド ↑ミ ↑レ ↑レ | ↑ソ ↑ファ# ↑ソ ↑レ シ ソ ラ シ ↑ド | ↑レ ↑ミ ↑レ ↑ド シ ラ シ ソ ファ# | ソ ラ レ ファ# ラ ↑ド シ ラ シ',
    lyrics: '',
  },
  {
    id: 'sample-danube', sample: true, category: 'classic', bpm: 150, beatsPerBar: 3,
    title: '美しく青きドナウ（J.シュトラウス2世）',
    note: 'ワルツ主題全体（33小節）。オクターブの跳躍（楽譜: Mutopia Project）',
    text: 'ド ド ミ | ソ ソ2 | ↑ソ ↑ソ2 | ↑ミ ↑ミ2 | ド ド ミ | ソ ソ2 | ↑ソ ↑ソ2 | ↑ファ ↑ファ2 | ↓シ ↓シ レ | ラ ラ2 | ↑ラ ↑ラ2 | ↑ファ ↑ファ2 | ↓シ ↓シ レ | ラ ラ2 | ↑ラ ↑ラ2 | ↑ミ ↑ミ2 | ド ド ミ | ソ ↑ド2 | ↑↑ド ↑↑ド2 | ↑ソ ↑ソ2 | ド ド ミ | ソ ↑ド2 | ↑↑ド ↑↑ド2 | ↑ラ ↑ラ2 | レ レ ファ | ラ ラ4 | ファ# | ソ ↑ミ4 | ↑ド | ミ ミ2 | レ ラ2 | ソ ド1.5 ↑ド0.5 | ↑ド3',
    lyrics: '',
  },
  {
    id: 'sample-gymnopedie', sample: true, category: 'classic', bpm: 72, beatsPerBar: 3,
    title: 'ジムノペディ第1番（サティ）',
    note: '最初の2つのフレーズ（35小節）。息のコントロールに（楽譜: Mutopia Project）',
    text: '休 ↑ファ# ↑ラ | ↑ソ ↑ファ# ↑ド# | シ ↑ド# ↑レ | ラ3 | ファ#12 | 休 ↑ファ# ↑ラ | ↑ソ ↑ファ# ↑ド# | シ ↑ド# ↑レ | ラ3 | ↑ド#3 | ↑ファ#3 | ミ9 | ラ シ ↑ド | ↑ミ ↑レ シ | ↑レ ↑ド シ | ↑レ5 | ↑レ | ↑ミ ↑ファ ↑ソ | ↑ラ ↑ド ↑レ | ↑ミ ↑レ シ | ↑レ5 | ↑レ | ↑ソ3 | ↑ファ#3 | シ ラ シ | ↑ド# ↑レ ↑ミ | ↑ド# ↑レ ↑ミ | ファ#2 ソ | ↑ド3 | ↑レ3',
    lyrics: '',
  },
  {
    id: 'sample-surprise', sample: true, category: 'classic', bpm: 96, beatsPerBar: 2,
    title: '交響曲第94番「驚愕」第2楽章（ハイドン）',
    note: 'ドミソの分散和音。同じ音を2回ずつ正確に',
    text: 'ド0.5 ド0.5 ミ0.5 ミ0.5 | ソ0.5 ソ0.5 ミ | ファ0.5 ファ0.5 レ0.5 レ0.5 | ↓シ0.5 ↓シ0.5 ↓ソ | ド0.5 ド0.5 ミ0.5 ミ0.5 | ソ0.5 ソ0.5 ↑ド | 休2',
    lyrics: '',
  },
  {
    id: 'sample-entertainer', sample: true, category: 'classic', bpm: 76, beatsPerBar: 2,
    title: 'エンターテイナー（ジョプリン）',
    note: '前奏＋Aメロ（21小節）。半音とシンコペーション（楽譜: Mutopia Project）',
    text: '休1.25 ↑↑レ0.25 ↑↑ミ0.25 ↑↑ド0.25 | ↑ラ0.5 ↑シ0.25 ↑ソ0.5 ↑レ0.25 ↑ミ0.25 ↑ド0.25 | ラ0.5 シ0.25 ソ0.5 レ0.25 ミ0.25 ド0.25 | 休2.25 | ↑ソ0.5 レ0.25 レ#0.25 ミ0.25 ↑ド0.5 | ミ0.25 ↑ド0.5 ミ0.25 ↑ド1.5 | ↑↑ド0.25 ↑↑レ0.25 ↑↑レ#0.25 ↑↑ミ0.25 ↑↑ド0.25 ↑↑レ0.25 | ↑↑ミ0.5 ↑シ0.25 ↑↑レ0.5 ↑↑ド1.5 | レ0.25 レ#0.25 ミ0.25 ↑ド0.5 | ミ0.25 ↑ド0.5 ミ0.25 ↑ド1.75 | ↑ラ0.25 ↑ソ0.25 ↑ファ#0.25 ↑ラ0.25 ↑↑ド0.25 | ↑↑ミ0.5 ↑↑レ0.25 ↑↑ド0.25 ↑ラ0.25 ↑↑レ1.5 | レ0.25 レ#0.25 ミ0.25 ↑ド0.5 | ミ0.25 ↑ド0.5 ミ0.25 ↑ド1.5 | ↑↑ド0.25 ↑↑レ0.25 ↑↑レ#0.25 ↑↑ミ0.25 ↑↑ド0.25 ↑↑レ0.25 | ↑↑ミ0.5 ↑シ0.25 ↑↑レ0.5 ↑↑ド1.5 | ↑↑ド0.25 ↑↑レ0.25 ↑↑ミ0.25 ↑↑ド0.25 ↑↑レ0.25 | ↑↑ミ0.5 ↑↑ド0.25 ↑↑レ0.25 ↑↑ド0.25 ↑↑ミ0.25 ↑↑ド0.25 ↑↑レ0.25 | ↑↑ミ0.5 ↑↑ド0.25 ↑↑レ0.25 ↑↑ド0.25 ↑↑ミ0.25 ↑↑ド0.25 ↑↑レ0.25 | ↑↑ミ0.5 ↑シ0.25 ↑↑レ0.5 ↑↑ド1.5 休1.25',
    lyrics: '',
  },
  // ── Folk songs, nursery songs, hymns ──
  {
    id: 'sample-jingle', sample: true, category: 'folk', bpm: 120, beatsPerBar: 4,
    title: 'ジングルベル（ピアポント）',
    note: '1コーラス。同じ音の連打をそろえる',
    text: 'ミ ミ ミ2 | ミ ミ ミ2 | ミ ソ ド1.5 レ0.5 | ミ4 | ファ ファ ファ1.5 ファ0.5 | ファ ミ ミ ミ0.5 ミ0.5 | ミ レ レ ミ | レ2 ソ2 | ミ ミ ミ2 | ミ ミ ミ2 | ミ ソ ド1.5 レ0.5 | ミ4 | ファ ファ ファ ファ | ファ ミ ミ ミ0.5 ミ0.5 | ソ ソ ファ レ | ド4',
    lyrics: '',
  },
  {
    id: 'sample-saints', sample: true, category: 'folk', bpm: 112, beatsPerBar: 4,
    title: '聖者の行進（黒人霊歌）',
    note: '長い音を保ってリズムに乗る',
    text: '休 ド ミ ファ | ソ4 | 休 ド ミ ファ | ソ4 | 休 ド ミ ファ | ソ2 ミ2 | ド2 ミ2 | レ4 | 休 ミ ミ レ | ド3 ド | ミ2 ソ2 | ソ ファ3 | 休 ミ ファ ソ | ミ2 ド2 | レ4 | ド4',
    lyrics: '',
  },
  {
    id: 'sample-auldlang', sample: true, category: 'folk', bpm: 84, beatsPerBar: 4,
    title: '蛍の光（スコットランド民謡）',
    note: '1コーラス。付点のリズムとゆったりした跳躍',
    text: '休3 ↓ソ | ド1.5 ド0.5 ド ミ | レ1.5 ド0.5 レ ミ0.5 レ0.5 | ド1.5 ド0.5 ミ ソ | ラ3 ラ | ソ1.5 ミ0.5 ミ ド | レ1.5 ド0.5 レ ミ0.5 レ0.5 | ド1.5 ↓ラ0.5 ↓ラ ↓ソ | ド3 ラ | ソ1.5 ミ0.5 ミ ド | レ1.5 ド0.5 レ ラ | ソ1.5 ミ0.5 ミ ソ | ラ3 ↑ド | ソ1.5 ミ0.5 ミ ド | レ1.5 ド0.5 レ ミ0.5 レ0.5 | ド1.5 ↓ラ0.5 ↓ラ ↓ソ | ド4',
    lyrics: '',
  },
  {
    id: 'sample-london', sample: true, category: 'folk', bpm: 108, beatsPerBar: 4,
    title: 'ロンドン橋（イギリス民謡）',
    note: '1コーラス。やさしい順次進行',
    text: 'ソ1.5 ラ0.5 ソ ファ | ミ ファ ソ2 | レ ミ ファ2 | ミ ファ ソ2 | ソ1.5 ラ0.5 ソ ファ | ミ ファ ソ2 | レ2 ソ2 | ミ ド2 休',
    lyrics: '',
  },
  {
    id: 'sample-mary', sample: true, category: 'folk', bpm: 108, beatsPerBar: 4,
    title: 'メリーさんの羊（アメリカ民謡）',
    note: '1コーラス。ドレミの3音だけで始められる',
    text: 'ミ レ ド レ | ミ ミ ミ2 | レ レ レ2 | ミ ソ ソ2 | ミ レ ド レ | ミ ミ ミ ミ | レ レ ミ レ | ド4',
    lyrics: '',
  },
  {
    id: 'sample-twinkle', sample: true, category: 'folk', bpm: 96, beatsPerBar: 4,
    title: 'きらきら星（フランス民謡／モーツァルト変奏曲の主題）',
    note: 'いちばんやさしい曲。まずはここから',
    text: 'ド ド ソ ソ | ラ ラ ソ2 | ファ ファ ミ ミ | レ レ ド2 | ソ ソ ファ ファ | ミ ミ レ2 | ソ ソ ファ ファ | ミ ミ レ2 | ド ド ソ ソ | ラ ラ ソ2 | ファ ファ ミ ミ | レ レ ド2',
    lyrics: '',
  },
  {
    id: 'sample-frog', sample: true, category: 'folk', bpm: 100, beatsPerBar: 4,
    title: 'かえるの合唱（ドイツ民謡）',
    note: '同じ音の連続をそろえる',
    text: 'ド レ ミ ファ | ミ レ ド2 | ミ ファ ソ ラ | ソ ファ ミ2 | ド2 ド2 | ド2 ド2 | ド0.5 ド0.5 レ0.5 レ0.5 ミ0.5 ミ0.5 ファ0.5 ファ0.5 | ミ レ ド2',
    lyrics: '',
  },
  {
    id: 'sample-sakura', sample: true, category: 'folk', bpm: 72, beatsPerBar: 4,
    title: 'さくらさくら（日本古謡）',
    note: '歌詞つき。日本の音階（ミ・ファ・ラ・シ・ド）',
    text: 'ラ ラ シ2 | ラ ラ シ2 | ラ シ ↑ド シ | ラ シ0.5 ラ0.5 ファ2 | ミ ド ミ ファ | ミ ミ0.5 ド0.5 ↓シ2 | ラ シ ↑ド シ | ラ シ0.5 ラ0.5 ファ2 | ミ ド ミ ファ | ミ ミ0.5 ド0.5 ↓シ2 | ラ ラ シ2 | ラ ラ シ2 | ミ ファ シ0.5 ラ0.5 ファ | ミ4',
    lyrics: 'さ く ら さ く ら や よ い の そ ら ー は み わ た す か ぎ ー り か す み か く も ー か に お い ぞ い ず ー る い ざ や い ざ や み に ゆ ー か ん',
  },
  {
    id: 'sample-greensleeves', sample: true, category: 'folk', bpm: 150, beatsPerBar: 6,
    title: 'グリーンスリーブス（イングランド民謡）',
    note: '1コーラス（歌＋サビ）。短調の6/8拍子をなめらかに',
    text: '休5 ラ | ↑ド2 ↑レ ↑ミ1.5 ↑ファ0.5 ↑ミ | ↑レ2 シ ソ1.5 ラ0.5 シ | ↑ド2 ラ ラ1.5 ソ#0.5 ラ | シ2 ソ# ミ2 ラ | ↑ド2 ↑レ ↑ミ1.5 ↑ファ0.5 ↑ミ | ↑レ2 シ ソ1.5 ラ0.5 シ | ↑ド1.5 シ0.5 ラ ソ#1.5 ファ#0.5 ソ# | ラ3 ラ2 休 | ↑ソ3 ↑ソ1.5 ↑ファ#0.5 ↑ミ | ↑レ2 シ ソ1.5 ラ0.5 シ | ↑ド2 ラ ラ1.5 ソ#0.5 ラ | シ2 ソ# ミ3 | ↑ソ3 ↑ソ1.5 ↑ファ#0.5 ↑ミ | ↑レ2 シ ソ1.5 ラ0.5 シ | ↑ド1.5 シ0.5 ラ ソ#1.5 ファ#0.5 ソ# | ラ6',
    lyrics: '',
  },
  {
    id: 'sample-amazing', sample: true, category: 'folk', bpm: 80, beatsPerBar: 3,
    title: 'アメイジング・グレイス（賛美歌）',
    note: 'ゆったり大きく。息を長く使う練習に',
    text: '休2 レ | ソ2 シ0.5 ソ0.5 | シ2 ラ | ソ2 ミ | レ2 レ | ソ2 シ0.5 ソ0.5 | シ2 ラ | ↑レ2 シ | ↑レ2 シ0.5 ↑レ0.5 | シ2 ソ | レ2 ミ | レ2 レ | ソ2 シ0.5 ソ0.5 | シ2 ラ | ソ3',
    lyrics: '',
  },
]

const LIB_KEY = 'vtSongs'

export function loadSongs(): Song[] {
  let mine: Song[] = []
  try {
    const l = JSON.parse(localStorage.getItem(LIB_KEY) ?? '[]')
    if (Array.isArray(l)) mine = l
  } catch { /* ignore */ }
  // Samples keep their play history in the same store
  const samples = SAMPLE_SONGS.map(s => ({ ...s, history: mine.find(m => m.id === s.id)?.history }))
  return [...mine.filter(m => !m.sample), ...samples]
}

function persist(all: Song[]) {
  // samples are stored only for their history
  const data = all.map(s => s.sample ? { id: s.id, sample: true, history: s.history } : s)
  try { localStorage.setItem(LIB_KEY, JSON.stringify(data)) } catch { /* ignore */ }
}

export function saveSong(song: Song) {
  const all = loadSongs()
  const i = all.findIndex(s => s.id === song.id)
  if (i >= 0) all[i] = song; else all.unshift(song)
  persist(all)
}

export function deleteSong(id: string) {
  persist(loadSongs().filter(s => s.id !== id))
}

export function recordSongScore(id: string, score: number, from: number, to: number) {
  const all = loadSongs()
  const s = all.find(x => x.id === id)
  if (!s) return
  s.history = [{ date: new Date().toISOString(), score, from, to }, ...(s.history ?? [])].slice(0, 30)
  persist(all)
}

export function newSongId() {
  return 'song-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}
