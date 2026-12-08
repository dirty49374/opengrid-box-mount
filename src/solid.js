import triangulate from 'cdt2d'
import cutter from './snap-in-slot.json' with { type: 'json' }
import {
  faces,
  panelBox,
  planSockets,
  round,
  tangentAxes,
  validateDesign,
  SOCKET_DEPTH,
} from './design.js'

const key = (p) => p.join(',')
const edgeKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a)
const sorted = (values) => [...new Set(values)].sort((a, b) => a - b)
const parity = (map, k, value) =>
  map.has(k) ? map.delete(k) : map.set(k, value)

export function normal(a, b, c) {
  const u = b.map((n, i) => n - a[i]),
    v = c.map((n, i) => n - a[i])
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ]
}

// Occupancy only changes at panel boundaries. Union all panels before extracting
// the exterior, so intersecting walls and shared cell faces produce one skin.
function stockSurface(boxes, plane) {
  if (!boxes.length) return
  const coords = [0, 1, 2].map((a) =>
    sorted(boxes.flatMap((b) => [b.lo[a], b.hi[a]])),
  )
  const [nx, ny, nz] = coords.map((c) => c.length - 1)
  const steps = [ny * nz, nz, 1],
    cells = new Uint8Array(nx * ny * nz)
  for (const { lo, hi } of boxes) {
    const low = lo.map((v, i) => coords[i].indexOf(v)),
      high = hi.map((v, i) => coords[i].indexOf(v))
    for (let x = low[0]; x < high[0]; x++)
      for (let y = low[1]; y < high[1]; y++) {
        const base = x * steps[0] + y * steps[1]
        cells.fill(1, base + low[2], base + high[2])
      }
  }
  for (let x = 0; x < nx; x++)
    for (let y = 0; y < ny; y++)
      for (let z = 0; z < nz; z++) {
        const idx = [x, y, z],
          n = x * steps[0] + y * steps[1] + z
        if (!cells[n]) continue
        for (let a = 0; a < 3; a++)
          for (const sign of [-1, 1]) {
            const adj = idx[a] + sign
            if (
              adj >= 0 &&
              adj < coords[a].length - 1 &&
              cells[n + sign * steps[a]]
            )
              continue
            const [b, c] = tangentAxes(a),
              p = coords[a][idx[a] + (sign > 0 ? 1 : 0)]
            const ring = [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ].map(([db, dc]) => {
              const v = []
              v[a] = p
              v[b] = coords[b][idx[b] + db]
              v[c] = coords[c][idx[c] + dc]
              return v
            })
            plane(a, p, sign, ring)
          }
      }
}

// Reuse the pocket's actual detents, tapered flanks and round seat. Only the
// straight entry is resized. Its bottom and entry caps open onto stock planes.
function socketSurface({ cx, cy, entry, dir }, plane, triangle) {
  const pts = cutter.vertices.map(([x, y, z]) => {
    const mouth = y === -25,
      depth = round(SOCKET_DEPTH - z)
    if (dir === 'front')
      return [round(cx - x), mouth ? entry : round(cy + y), depth]
    if (dir === 'left')
      return [mouth ? entry : round(cx - y), round(cy - x), depth]
    return [mouth ? entry : round(cx + y), round(cy + x), depth]
  })
  for (const ids of cutter.triangles) {
    const vs = ids.map((i) => pts[i])
    if (vs.every((v) => v[2] === 0)) plane(2, 0, -1, vs)
    else if (ids.every((i) => cutter.vertices[i][1] === -25))
      plane(dir === 'front' ? 1 : 0, entry, dir === 'left' ? 1 : -1, vs)
    else triangle(vs.reverse())
  }
}

// A pocket opens along an existing stock edge. Split overlapping collinear
// intervals at all endpoints and keep those with odd coverage. This also keeps
// vertices shared with adjacent planes when a long edge meets shorter ones.
function contours(edges) {
  const result = [],
    lines = new Map()
  for (const [p, q] of edges) {
    const a = p[0] === q[0] ? 1 : p[1] === q[1] ? 0 : -1
    if (a === -1) {
      result.push([p, q])
      continue
    }
    const level = p[1 - a],
      id = [a, level].join(',')
    if (!lines.has(id)) lines.set(id, { a, level, events: new Map() })
    const events = lines.get(id).events
    for (const t of [p[a], q[a]]) events.set(t, (events.get(t) || 0) + 1)
  }
  for (const { a, level, events } of lines.values()) {
    let open = false,
      last
    const point = (t) => (a === 0 ? [t, level] : [level, t])
    for (const t of sorted(events.keys())) {
      if (open) result.push([point(last), point(t)])
      if (events.get(t) % 2) open = !open
      last = t
    }
  }
  return result
}

export function build(d) {
  validateDesign(d)
  const active = new Set(d.panels),
    selected = faces(d).filter((f) => active.has(f.key))
  const { sockets, errors } = planSockets(d, selected)
  const vertices = [],
    triangles = [],
    ids = new Map(),
    planes = new Map()
  function triangle(vs) {
    triangles.push(
      vs.map((p) => {
        const k = key(p)
        if (!ids.has(k)) {
          ids.set(k, vertices.length)
          vertices.push(p)
        }
        return ids.get(k)
      }),
    )
  }
  function plane(a, p, sign, vs) {
    const k = [a, p, sign].join('/'),
      [b, c] = tangentAxes(a)
    if (!planes.has(k)) planes.set(k, { a, p, sign, edges: new Map() })
    const edges = planes.get(k).edges,
      points = vs.map((v) => [v[b], v[c]])
    points.forEach((v, i) => {
      const w = points[(i + 1) % points.length]
      parity(edges, edgeKey(key(v), key(w)), [v, w])
    })
  }
  stockSurface(
    selected.map((f) => panelBox(f, d)),
    plane,
  )
  if (!errors.length)
    for (const socket of sockets) socketSurface(socket, plane, triangle)
  for (const { a, p, sign, edges } of planes.values()) {
    const points = [],
      lookup = new Map(),
      [b, c] = tangentAxes(a)
    const segments = contours(edges.values()).map((edge) =>
      edge.map((point) => {
        const k = key(point)
        if (!lookup.has(k)) {
          lookup.set(k, points.length)
          points.push(point)
        }
        return lookup.get(k)
      }),
    )
    for (const indices of triangulate(points, segments, {
      exterior: false,
      delaunay: false,
    })) {
      const vs = indices.map((i) => {
        const v = []
        v[a] = p
        ;[v[b], v[c]] = points[i]
        return v
      })
      if (normal(...vs)[a] * sign < 0) vs.reverse()
      triangle(vs)
    }
  }
  const mesh = { vertices, triangles },
    topology = analyze(mesh)
  if (!topology.closed && triangles.length)
    errors.push(
      '면이 모서리 또는 꼭짓점에서만 닿습니다. 연결할 면을 추가하거나 분리하세요.',
    )
  if (!triangles.length && !errors.length) errors.push('출력할 면을 켜세요.')
  return { ...mesh, ...topology, sockets, errors }
}

export function analyze({ vertices, triangles }) {
  const edges = new Map(),
    adj = triangles.map(() => []),
    incident = vertices.map(() => [])
  let closed = true
  triangles.forEach((tri, i) => {
    for (const v of tri) incident[v].push(i)
    for (let t = 0; t < 3; t++) {
      const a = tri[t],
        b = tri[(t + 1) % 3],
        k = edgeKey(a, b)
      const e = edges.get(k)
      if (!e) edges.set(k, { a, b, i, count: 1 })
      else {
        if (a !== e.b || b !== e.a || ++e.count !== 2) closed = false
        adj[i].push(e.i)
        adj[e.i].push(i)
      }
    }
  })
  for (const e of edges.values()) if (e.count !== 2) closed = false
  // Verify a single fan around each vertex, including point-only contacts.
  if (closed)
    for (const fan of incident) {
      if (!fan.length) continue
      const pending = new Set(fan),
        stack = [fan[0]]
      while (stack.length) {
        const i = stack.pop()
        if (pending.delete(i))
          stack.push(...adj[i].filter((n) => pending.has(n)))
      }
      if (pending.size) {
        closed = false
        break
      }
    }
  const seen = new Set(),
    shells = []
  for (let j = 0; j < triangles.length; j++) {
    if (seen.has(j)) continue
    const stack = [j],
      members = []
    let volume = 0
    while (stack.length) {
      const i = stack.pop()
      if (seen.has(i)) continue
      seen.add(i)
      members.push(i)
      stack.push(...adj[i].filter((n) => !seen.has(n)))
      const [a, b, c] = triangles[i].map((id) => vertices[id]),
        n = normal(a, b, c)
      volume += a.reduce((s, v, k) => s + v * n[k], 0) / 6
    }
    shells.push({ members, volume })
  }
  return { closed, shells, volume: shells.reduce((s, x) => s + x.volume, 0) }
}
