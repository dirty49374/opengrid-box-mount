export const AXES = ['X', 'Y', 'Z']
export const PITCH = 28
export const MIN_BASE = 6.4
export const SOCKET_DEPTH = 4.15
export const round = (n) => Math.round(n * 1e6) / 1e6
export const sum = (list) => round(list.reduce((a, b) => a + b, 0))
export const ticks = (widths) =>
  widths.reduce((out, size) => [...out, round(out.at(-1) + size)], [0])
export const faceKey = (axis, plane, u, v) => [axis, plane, u, v].join('/')
export const tangentAxes = (axis) => [(axis + 1) % 3, (axis + 2) % 3]

export function faces(design) {
  const lines = design.sizes.map(ticks)
  const result = []
  for (let a = 0; a < 3; a++) {
    const [b, c] = tangentAxes(a)
    for (const [p, coordinate] of lines[a].entries()) {
      for (let u = 0; u < design.sizes[b].length; u++) {
        for (let v = 0; v < design.sizes[c].length; v++) {
          const lo = [],
            hi = []
          lo[a] = hi[a] = coordinate
          lo[b] = lines[b][u]
          hi[b] = lines[b][u + 1]
          lo[c] = lines[c][v]
          hi[c] = lines[c][v + 1]
          result.push({ a, p, u, v, lo, hi, key: faceKey(a, p, u, v) })
        }
      }
    }
  }
  return result
}

export function preset(kind = 'grid') {
  if (kind === 'base')
    return {
      version: 1,
      sizes: [[84], [56], [42]],
      wall: 3,
      mounting: 'front',
      panels: [faceKey(2, 0, 0, 0)],
    }
  const brackets = kind === 'brackets'
  const sizes = brackets
    ? [[33, 2, 56, 2, 33], [23, 40, 23], [34.4]]
    : [
        [42, 42, 56],
        [42, 42],
        [28, 28],
      ]
  const d = {
    version: 1,
    sizes,
    wall: 3,
    mounting: brackets ? 'split' : 'front',
    panels: [],
  }
  d.panels = faces(d)
    .filter(({ a, p, u, v }) => {
      if (brackets) {
        if (a === 2) return p === 0 ? u !== 2 : (u === 0 || u === 4) && v !== 1
        if (a === 0) return (p === 0 || p === 5) && u !== 1
        return (p === 0 || p === 3) && (v === 0 || v === 4)
      }
      if (a === 2) return p === 0 || (p === 1 && u === 0)
      if (a === 1)
        return p === 2 || (p === 1 && (v === 2 || (v === 1 && u === 0)))
      return p === 0 || p === 3 || p === 1 || (p === 2 && v === 0)
    })
    .map((f) => f.key)
  return d
}

// Preserve existing planes by position. A split copies a face to both children.
// A merge keeps a panel if either contributing cell had that face.
export function repartition(design, axis, widths) {
  const next = structuredClone(design)
  next.sizes[axis] = widths
  const oldFaces = faces(design).filter((f) => design.panels.includes(f.key))
  next.panels = faces(next)
    .filter((f) =>
      oldFaces.some(
        (o) =>
          o.a === f.a &&
          o.lo[f.a] === f.lo[f.a] &&
          tangentAxes(f.a).every((k) => o.lo[k] < f.hi[k] && f.lo[k] < o.hi[k]),
      ),
    )
    .map((f) => f.key)
  return next
}

export function validateDesign(d) {
  if (
    !d ||
    d.version !== 1 ||
    !Array.isArray(d.sizes) ||
    d.sizes.length !== 3 ||
    !d.sizes.every(
      (row) =>
        Array.isArray(row) &&
        row.length >= 1 &&
        row.length <= 12 &&
        row.every((n) => Number.isFinite(n) && n >= 1) &&
        sum(row) <= 1000,
    )
  )
    throw Error(
      '각 축은 1~12칸, 각 칸은 1 mm 이상, 전체 길이는 1000 mm 이하여야 합니다.',
    )
  if (!(Number.isFinite(d.wall) && d.wall >= 1 && d.wall <= 10))
    throw Error('벽 두께는 1~10 mm 범위입니다.')
  if (!['front', 'split'].includes(d.mounting))
    throw Error('슬롯 배치를 확인하세요.')
  const keys = new Set(faces(d).map((f) => f.key))
  if (
    !Array.isArray(d.panels) ||
    d.panels.length > keys.size ||
    !d.panels.every((k) => keys.has(k)) ||
    new Set(d.panels).size !== d.panels.length
  )
    throw Error('저장된 면 정보가 격자와 일치하지 않습니다.')
}

export function panelBox(f, design) {
  const lo = [...f.lo],
    hi = [...f.hi],
    a = f.a
  const end = sum(design.sizes[a]),
    wall = design.wall
  const t = Math.min(
    end,
    a === 2 && f.p === 0 ? Math.max(wall, MIN_BASE) : wall,
  )
  const start = Math.max(0, Math.min(end - t, lo[a] - t / 2))
  lo[a] = round(start)
  hi[a] = round(start + t)
  return { lo, hi }
}

function gridCenters(span) {
  const n = Math.floor(span / PITCH)
  return Array.from({ length: n }, (_, i) =>
    round((span - (n - 1) * PITCH) / 2 + i * PITCH),
  )
}

// Test the entire footprint, including the entry run, against the enabled floor.
function covered(tiles, x0, x1, y0, y1) {
  let area = 0
  for (const { lo, hi } of tiles) {
    area +=
      Math.max(0, Math.min(hi[0], x1) - Math.max(lo[0], x0)) *
      Math.max(0, Math.min(hi[1], y1) - Math.max(lo[1], y0))
  }
  return Math.abs(area - (x1 - x0) * (y1 - y0)) < 1e-5
}

export function planSockets(d, selected) {
  const [w, h, z] = d.sizes.map(sum)
  const xs = gridCenters(w),
    ys = gridCenters(h),
    sockets = [],
    errors = []
  const floor = selected.filter((f) => f.a === 2 && f.p === 0)
  if (z < Math.max(MIN_BASE, d.wall))
    errors.push('Z 길이가 장착 바닥 두께보다 작습니다.')
  if (!xs.length || !ys.length)
    errors.push('장착면의 X·Y 길이는 각각 최소 28 mm입니다.')
  if (d.mounting === 'front' && ys.length) {
    for (const cx of xs) {
      const cy = ys[0]
      if (covered(floor, cx - 14, cx + 14, 0, cy + 14))
        sockets.push({ cx, cy, entry: 0, dir: 'front' })
    }
  }
  if (d.mounting === 'split') {
    if (xs.length < 3)
      errors.push('좌우 브래킷은 X 방향으로 28 mm 피치 3개 이상이 필요합니다.')
    if (xs.length >= 3) {
      const boxes = selected.map((f) => panelBox(f, d))
      const left = Math.max(
        0,
        ...boxes.filter((b) => b.lo[0] < w / 2).map((b) => b.hi[0]),
      )
      const right = Math.min(
        w,
        ...boxes.filter((b) => b.hi[0] > w / 2).map((b) => b.lo[0]),
      )
      if (left >= right)
        errors.push(
          '좌우 브래킷의 진입 공간을 확보하려면 중앙 간격의 면을 해제하세요.',
        )
      else
        for (const cy of ys) {
          if (
            left - xs[0] >= 14 &&
            covered(floor, xs[0] - 14, left, cy - 14, cy + 14)
          )
            sockets.push({ cx: xs[0], cy, entry: left, dir: 'left' })
          if (
            xs.at(-1) - right >= 14 &&
            covered(floor, right, xs.at(-1) + 14, cy - 14, cy + 14)
          )
            sockets.push({ cx: xs.at(-1), cy, entry: right, dir: 'right' })
        }
    }
  }
  if (!sockets.length && !errors.length)
    errors.push(
      '입구에서 체결 중심까지 연속된 28 mm 장착 바닥을 하나 이상 켜세요.',
    )
  return { sockets, errors }
}
