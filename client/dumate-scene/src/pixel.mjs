// 原创像素绘制工具：逻辑像素网格 → 合并横向同色游程，供 SVG <rect> 输出。
// 只负责几何与字符色键，不涉及具体角色。

export const TRANSPARENT = new Set(['.', ' ', ''])

export function createCanvas(w, h) {
  const rows = new Array(h)
  for (let y = 0; y < h; y++) rows[y] = new Array(w).fill('.')
  const api = {
    w, h, rows,
    set(x, y, ch) {
      x = Math.round(x); y = Math.round(y)
      if (x < 0 || y < 0 || x >= w || y >= h) return api
      rows[y][x] = ch
      return api
    },
    rect(x, y, rw, rh, ch) {
      for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) api.set(x + i, y + j, ch)
      return api
    },
    frame(x, y, rw, rh, ch) {
      api.hline(x, y, rw, ch); api.hline(x, y + rh - 1, rw, ch)
      api.vline(x, y, rh, ch); api.vline(x + rw - 1, y, rh, ch)
      return api
    },
    hline(x, y, len, ch) { for (let i = 0; i < len; i++) api.set(x + i, y, ch); return api },
    vline(x, y, len, ch) { for (let j = 0; j < len; j++) api.set(x, y + j, ch); return api },
    px(x, y, ch) { return api.set(x, y, ch) },
    // 画在透明处才落笔（用于叠加层不破坏已有像素）
    under(x, y, ch) { if (api.get(x, y) === '.') api.set(x, y, ch); return api },
    get(x, y) { return (x < 0 || y < 0 || x >= w || y >= h) ? '.' : rows[y][x] },
    // 读取另一画布的一行字符（用于复用部件）
    stamp(other, ox, oy) {
      for (let y = 0; y < other.h; y++) for (let x = 0; x < other.w; x++) {
        const ch = other.rows[y][x]
        if (!TRANSPARENT.has(ch)) api.set(ox + x, oy + y, ch)
      }
      return api
    },
  }
  return api
}

// 横向同色游程
export function toRuns(canvas) {
  const runs = []
  for (let y = 0; y < canvas.h; y++) {
    const row = canvas.rows[y]
    let x = 0
    while (x < canvas.w) {
      const ch = row[x]
      if (TRANSPARENT.has(ch)) { x++; continue }
      let len = 1
      while (x + len < canvas.w && row[x + len] === ch) len++
      runs.push({ x, y, w: len, c: ch })
      x += len
    }
  }
  return runs
}

// 字符行数组 → 画布（便于把纯像素图作为素材直接放进档案/测试）
export function fromRows(rows) {
  const h = rows.length, w = rows[0].length
  const c = createCanvas(w, h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) c.rows[y][x] = rows[y][x]
  return c
}

// 统计非透明像素（素材覆盖自检）
export function solidCount(canvas) {
  let n = 0
  for (let y = 0; y < canvas.h; y++) for (let x = 0; x < canvas.w; x++) if (!TRANSPARENT.has(canvas.rows[y][x])) n++
  return n
}