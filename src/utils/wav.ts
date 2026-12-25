// 16-bit mono WAV with an extra "klbl" chunk holding JSON labels (players ignore it).

/** Averages each output step, which is enough of a low-pass for a voice sample. */
export function downsample(x: Float32Array, from: number, to: number): Float32Array {
  const k = Math.max(1, Math.round(from / to))
  if (k === 1) return x
  const out = new Float32Array(Math.floor(x.length / k))
  for (let i = 0; i < out.length; i++) { let s = 0; for (let j = 0; j < k; j++) s += x[i * k + j]; out[i] = s / k }
  return out
}

export function encodeWav(x: Float32Array, sampleRate: number, labels: unknown): Blob {
  const json = new TextEncoder().encode(JSON.stringify(labels))
  const pad = json.length % 2
  const head = new DataView(new ArrayBuffer(44 + 8 + json.length + pad))
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) head.setUint8(o + i, s.charCodeAt(i)) }
  const bytes = x.length * 2
  str(0, 'RIFF'); head.setUint32(4, head.byteLength - 8 + bytes, true); str(8, 'WAVEfmt ')
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true)
  head.setUint32(24, sampleRate, true); head.setUint32(28, sampleRate * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true)
  str(36, 'klbl'); head.setUint32(40, json.length, true)
  json.forEach((b, i) => head.setUint8(44 + i, b))
  const o = 44 + json.length + pad
  str(o, 'data'); head.setUint32(o + 4, bytes, true)
  const pcm = new DataView(new ArrayBuffer(bytes))
  for (let i = 0; i < x.length; i++) pcm.setInt16(i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true)
  return new Blob([head.buffer, pcm.buffer], { type: 'audio/wav' })
}
