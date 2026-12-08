import { zipSync, strToU8 } from 'fflate'
import { normal } from './solid.js'

const length = (v) => Math.hypot(...v)
const unit = (v) => v.map((t) => t / length(v))
const dot = (a, b) => a.reduce((s, v, k) => s + v * b[k], 0)
const delta = (a, b) => a.map((v, i) => v - b[i])
const cross = (a, b) => normal([0, 0, 0], a, b)
const edgeKey = (a, b) => (a < b ? a + ':' + b : b + ':' + a)

function contains(mesh, shell, point) {
  let angle = 0
  for (const i of shell.members) {
    const [a, b, c] = mesh.triangles[i].map((k) =>
      delta(mesh.vertices[k], point),
    )
    angle +=
      2 *
      Math.atan2(
        dot(a, cross(b, c)),
        length(a) * length(b) * length(c) +
          dot(a, b) * length(c) +
          dot(b, c) * length(a) +
          dot(c, a) * length(b),
      )
  }
  return Math.abs(angle) > 2 * Math.PI
}

function bodies(mesh) {
  const groups = mesh.shells
    .filter((s) => s.volume > 0)
    .sort((a, b) => a.volume - b.volume)
    .map((outer) => ({ outer, voids: [] }))
  for (const hole of mesh.shells.filter((s) => s.volume < 0)) {
    const p = mesh.vertices[mesh.triangles[hole.members[0]][0]]
    const body = groups.find((g) => contains(mesh, g.outer, p))
    if (!body) throw Error('닫힌 내부 공간의 외피를 찾을 수 없습니다.')
    body.voids.push(hole)
  }
  return groups
}

function stl(mesh) {
  const bytes = new Uint8Array(84 + mesh.triangles.length * 50),
    view = new DataView(bytes.buffer)
  bytes.set(strToU8('openGrid Box Mount / millimeters'))
  view.setUint32(80, mesh.triangles.length, true)
  mesh.triangles.forEach((t, i) => {
    const vs = t.map((k) => mesh.vertices[k]),
      data = [...unit(normal(...vs)), ...vs.flat()]
    data.forEach((v, j) => view.setFloat32(84 + 50 * i + 4 * j, v, true))
  })
  return bytes
}

function threeMF(mesh) {
  const objects = [],
    items = []
  bodies(mesh).forEach(({ outer, voids }, i) => {
    const ids = new Map(),
      vs = [],
      tris = []
    for (const shell of [outer, ...voids])
      for (const j of shell.members) {
        const t = mesh.triangles[j].map((id) => {
          if (!ids.has(id)) {
            ids.set(id, vs.length)
            const [x, y, z] = mesh.vertices[id]
            vs.push(`<vertex x="${x}" y="${y}" z="${z}"/>`)
          }
          return ids.get(id)
        })
        tris.push(`<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`)
      }
    objects.push(
      `<object id="${i + 1}" type="model" name="Box mount ${i + 1}"><mesh><vertices>${vs.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>`,
    )
    items.push(`<item objectid="${i + 1}"/>`)
  })
  const types =
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
  const rels =
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/3dmodel.model"/></Relationships>'
  const model = `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">openGrid Box Mount</metadata><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`
  return zipSync({
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  })
}

// Join connected coplanar triangles into editable planar CAD faces. Keep
// tessellated curved flanks at the same resolution used by the print mesh.
function planarFaces(mesh, shell) {
  const planes = new Map()
  for (const id of shell.members) {
    const ids = mesh.triangles[id],
      vs = ids.map((i) => mesh.vertices[i]),
      n = unit(normal(...vs))
    const key = [...n, dot(n, vs[0])].map((x) => Math.round(x * 1e7)).join(',')
    if (!planes.has(key)) planes.set(key, { n, tris: [] })
    planes.get(key).tris.push(ids)
  }
  const result = []
  for (const { tris, n } of planes.values()) {
    const owners = new Map(),
      adj = tris.map(() => [])
    tris.forEach((t, i) =>
      t.forEach((a, j) => {
        const k = edgeKey(a, t[(j + 1) % 3]),
          other = owners.get(k)
        if (other !== undefined) {
          adj[i].push(other)
          adj[other].push(i)
        } else owners.set(k, i)
      }),
    )
    const seen = new Set()
    for (let i = 0; i < tris.length; i++) {
      if (seen.has(i)) continue
      const stack = [i],
        boundary = new Map(),
        group = []
      while (stack.length) {
        const t = stack.pop()
        if (seen.has(t)) continue
        seen.add(t)
        group.push(tris[t])
        stack.push(...adj[t])
        tris[t].forEach((a, j) => {
          const b = tris[t][(j + 1) % 3],
            k = edgeKey(a, b)
          if (boundary.has(k)) boundary.delete(k)
          else boundary.set(k, [a, b])
        })
      }
      const next = new Map(boundary.values())
      if (next.size !== boundary.size) {
        for (const t of group) result.push({ n, loops: [t] })
        continue
      }
      const loops = []
      while (next.size) {
        const start = next.keys().next().value,
          loop = []
        let a = start
        do {
          loop.push(a)
          const b = next.get(a)
          next.delete(a)
          a = b
        } while (a !== start)
        loops.push(loop)
      }
      const area = (loop) =>
        loop.reduce(
          (s, a, j) =>
            s +
            dot(
              n,
              cross(
                mesh.vertices[a],
                mesh.vertices[loop[(j + 1) % loop.length]],
              ),
            ),
          0,
        )
      loops.sort((a, b) => area(b) - area(a))
      result.push({ n, loops })
    }
  }
  return result
}

function step(mesh) {
  const lines = [],
    add = (s) => {
      lines.push('#' + (lines.length + 1) + '=' + s + ';')
      return '#' + lines.length
    }
  const list = (xs) => '(' + xs.join(',') + ')'
  const real = (n) => {
    const s = Number(n.toFixed(10)).toString().toUpperCase()
    return s.includes('.') || s.includes('E') ? s : s + '.'
  }
  const tuple = (p) => list(p.map(real))
  const coord = (p) => add("CARTESIAN_POINT(''," + tuple(p) + ')')
  const dir = (p) => add("DIRECTION(''," + tuple(p) + ')')
  const axis = (point, n, ref) =>
    add("AXIS2_PLACEMENT_3D(''," + [point, dir(n), dir(ref)].join(',') + ')')
  const app = add("APPLICATION_CONTEXT('automotive_design')")
  add(
    "APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000," +
      app +
      ')',
  )
  const pc = add("PRODUCT_CONTEXT(''," + app + ",'mechanical')")
  const product = add("PRODUCT('mount','openGrid Box Mount','',(" + pc + '))')
  const formation = add("PRODUCT_DEFINITION_FORMATION('',''," + product + ')')
  const dc = add(
    "PRODUCT_DEFINITION_CONTEXT('part definition'," + app + ",'design')",
  )
  const def = add(
    "PRODUCT_DEFINITION('design',''," + formation + ',' + dc + ')',
  )
  const defShape = add("PRODUCT_DEFINITION_SHAPE('',''," + def + ')')
  const mm = add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))')
  const rad = add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))')
  const sr = add('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())')
  const tol = add(
    'UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.000001),' +
      mm +
      ",'distance_accuracy_value','')",
  )
  const context = add(
    '(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((' +
      tol +
      ')) GLOBAL_UNIT_ASSIGNED_CONTEXT(' +
      list([mm, rad, sr]) +
      ") REPRESENTATION_CONTEXT('','3D'))",
  )
  const verts = new Map(),
    edges = new Map()
  function vertex(id) {
    if (!verts.has(id)) {
      const point = coord(mesh.vertices[id])
      verts.set(id, { point, vertex: add("VERTEX_POINT(''," + point + ')') })
    }
    return verts.get(id)
  }
  function edge(a, b) {
    const k = edgeKey(a, b)
    if (!edges.has(k)) {
      const start = vertex(a),
        end = vertex(b),
        v = delta(mesh.vertices[b], mesh.vertices[a])
      const vector = add(
        "VECTOR(''," + dir(unit(v)) + ',' + real(length(v)) + ')',
      )
      const line = add("LINE(''," + start.point + ',' + vector + ')')
      edges.set(k, {
        a,
        id: add(
          "EDGE_CURVE(''," +
            [start.vertex, end.vertex, line, '.T.'].join(',') +
            ')',
        ),
      })
    }
    const e = edges.get(k)
    return add(
      "ORIENTED_EDGE('',*,*," + e.id + ',' + (a === e.a ? '.T.' : '.F.') + ')',
    )
  }
  function shell(s, invert = false) {
    const fs = planarFaces(mesh, s).map(({ n, loops }) => {
      if (invert) {
        n = n.map((x) => -x)
        loops = loops.map((l) => [...l].reverse())
      }
      const p = loops[0][0],
        q = loops[0][1]
      const plane = add(
        "PLANE(''," +
          axis(
            vertex(p).point,
            n,
            unit(delta(mesh.vertices[q], mesh.vertices[p])),
          ) +
          ')',
      )
      const bounds = loops.map((ring, i) => {
        const path = add(
          "EDGE_LOOP(''," +
            list(ring.map((a, j) => edge(a, ring[(j + 1) % ring.length]))) +
            ')',
        )
        return add(
          (i ? 'FACE_BOUND' : 'FACE_OUTER_BOUND') + "(''," + path + ',.T.)',
        )
      })
      return add("ADVANCED_FACE(''," + list(bounds) + ',' + plane + ',.T.)')
    })
    return add("CLOSED_SHELL(''," + list(fs) + ')')
  }
  const items = [axis(coord([0, 0, 0]), [0, 0, 1], [1, 0, 0])]
  for (const { outer, voids } of bodies(mesh)) {
    const outerId = shell(outer)
    if (voids.length) {
      const holes = voids.map((v) =>
        add("ORIENTED_CLOSED_SHELL('',*," + shell(v, true) + ',.F.)'),
      )
      items.push(
        add("BREP_WITH_VOIDS('Box mount'," + outerId + ',' + list(holes) + ')'),
      )
    } else items.push(add("MANIFOLD_SOLID_BREP('Box mount'," + outerId + ')'))
  }
  const shape = add(
    "ADVANCED_BREP_SHAPE_REPRESENTATION(''," +
      list(items) +
      ',' +
      context +
      ')',
  )
  add('SHAPE_DEFINITION_REPRESENTATION(' + defShape + ',' + shape + ')')
  return strToU8(
    [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('Box Mount'),'2;1');",
      "FILE_NAME('box-mount.step','" +
        new Date().toISOString() +
        "',(''),(''),'Box Mount','Box Mount','');",
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));",
      'ENDSEC;',
      'DATA;',
      ...lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n'),
  )
}

export function exportFile(mesh, format) {
  if (mesh.errors.length || !mesh.closed || !mesh.triangles.length)
    throw Error(mesh.errors[0] || '출력할 솔리드가 없습니다.')
  if (format === 'stl') return stl(mesh)
  if (format === 'step') return step(mesh)
  if (format === '3mf') return threeMF(mesh)
  throw Error('지원하지 않는 파일 형식입니다.')
}
