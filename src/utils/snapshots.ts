// Collects short raw-audio snapshots while the pitch is steady, for glottal inverse filtering.
export class SnapshotCollector {
  snaps: { buf: Float32Array; f0: number }[] = []
  private recent: number[] = []
  private last = -Infinity
  constructor(private max: number, private gapSec: number) {}

  offer(buf: Float32Array, midi: number | null, now: number) {
    if (midi === null) { this.recent = []; return }
    this.recent.push(midi)
    if (this.recent.length > 4) this.recent.shift()
    if (this.recent.length < 4 || this.snaps.length >= this.max || now - this.last < this.gapSec) return
    if (Math.max(...this.recent) - Math.min(...this.recent) > 0.3) return
    this.last = now
    this.snaps.push({ buf: buf.slice(), f0: 440 * Math.pow(2, (midi - 69) / 12) })
  }
}
