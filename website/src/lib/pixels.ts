// A 5 × 7 pixel alphabet and small pictures, for signs and little screens.
const FONT: Record<string, string> = {
  A: '0E11111F111111', B: '1E11111E11111E', C: '0E11101010110E', D: '1E11111111111E', E: '1F10101E10101F', F: '1F10101E101010', G: '0E11101711110F', H: '1111111F111111',
  I: '0E04040404040E', J: '0702020202120C', K: '11121418141211', L: '1010101010101F', M: '111B1515111111', N: '11111915131111', O: '0E11111111110E', P: '1E11111E101010',
  Q: '0E11111115120D', R: '1E11111E141211', S: '0F10100E01011E', T: '1F040404040404', U: '1111111111110E', V: '11111111110A04', W: '1111111515150A', X: '11110A040A1111',
  Y: '1111110A040404', Z: '1F01020408101F', 0: '0E11131519110E', 1: '040C040404040E', 2: '0E11010204081F', 3: '1F02040201110E', 4: '02060A121F0202', 5: '1F101E0101110E',
  6: '0608101E11110E', 7: '1F010204080808', 8: '0E11110E11110E', 9: '0E11110F01020C', '.': '00000000000C0C', ',': '00000000060204', '!': '04040404000004', '?': '0E110102040004',
  "'": '06020400000000', '-': '0000001F000000', '+': '0004041F040400', ':': '000C0C000C0C00', '/': '00010204081000', '(': '02040808080402', ')': '08040202020408', '%': '18190204081303',
  '&': '0C12140815120D', '#': '0A0A1F0A1F0A0A', '=': '00001F001F0000', '*': '0004150E150400', '"': '0A0A0A00000000', '<': '02040810080402', '>': '08040201020408', '@': '0E11010D15150E', '$': '040F140E051E04', _: '0000000000001F',
}

export class Grid {
  data: Uint8Array
  constructor(readonly w: number, readonly h: number) { this.data = new Uint8Array(w * h) }
  clear() { this.data.fill(0) }
  set(x: number, y: number, v = 1) { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = v }
  get(x: number, y: number) { return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.data[y * this.w + x] : 0 }
  rect(x: number, y: number, w: number, h: number, v = 1) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, v) }
  line(x0: number, y0: number, x1: number, y1: number, v = 1, thick = 1) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; const y = y0 + (y1 - y0) * i / n; for (let a = 0; a < thick; a++) for (let b = 0; b < thick; b++) this.set(x + a, y + b, v) }
  }
  disc(cx: number, cy: number, r: number, v = 1) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.6) this.set(cx + x, cy + y, v) }
  /** Text at a scale; returns the x after the last letter. */
  text(s: string, x: number, y: number, scale = 1, v = 1) {
    for (const c of s.toUpperCase()) {
      const g = FONT[c]
      if (g) for (let r = 0; r < 7; r++) { const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16); for (let b = 0; b < 5; b++) if (bits >> (4 - b) & 1) this.rect(x + b * scale, y + r * scale, scale, scale, v) }
      x += (c === ' ' ? 4 : 6) * scale
    }
    return x
  }
  /** Rows of '#' and '.' */
  art(rows: string[], x: number, y: number, scale = 1, v = 1) { rows.forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') this.rect(x + i * scale, y + j * scale, scale, scale, v) })) }
}
export const textWidth = (s: string, scale = 1) => [...s].reduce((n, c) => n + (c === ' ' ? 4 : 6), 0) * scale - scale

/** Breaks text into lines no wider than `w`; words longer than a line are cut. */
export function wrap(s: string, w: number, scale = 1): string[] {
  const lines: string[] = []
  let line = ''
  for (let word of s.trim().split(/\s+/)) {
    while (textWidth(word, scale) > w) { if (line) { lines.push(line); line = '' } let n = word.length; while (n > 1 && textWidth(word.slice(0, n), scale) > w) n--; lines.push(word.slice(0, n)); word = word.slice(n) }
    if (!word) continue
    const next = line ? `${line} ${word}` : word
    if (textWidth(next, scale) > w) { lines.push(line); line = word } else line = next
  }
  if (line) lines.push(line)
  return lines
}

export const ICONS: Record<string, string[]> = {
  say: ['................', '..############..', '.##..........##.', '.#............#.', '.#..########..#.', '.#............#.', '.#..#####.....#.', '.#............#.', '.##..........##.', '..############..', '....###.........', '....##..........', '....#...........', '................', '................', '................'],
  wire: ['.....######.....', '....########....', '...##########...', '...##########...', '...##########...', '...##########...', '...##########...', '..############..', '..############..', '.....#....#.....', '.....#....#.....', '.....#....#.....', '.....#....#.....', '.....#....#.....', '.....#..........', '.....#..........'],
  run: ['................', '................', '.....##.........', '.....##.........', '....####........', '....#..#........', '....#..#........', '#####..##...####', '#####...#...####', '........#..#....', '........#..#....', '........####....', '.........##.....', '.........##.....', '................', '................'],
  plug: ['....########....', '....#..##..#....', '....#..##..#....', '....########....', '....########....', '...##########...', '...##########...', '...##########...', '...##########...', '...##########...', '....########....', '.....######.....', '.......##.......', '.......##.......', '.......##.......', '.......##.......'],
}
