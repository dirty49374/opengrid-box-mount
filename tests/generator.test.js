import assert from 'node:assert/strict'
import test from 'node:test'
import { unzipSync, strFromU8 } from 'fflate'
import {
  faces,
  faceKey,
  preset,
  repartition,
  sum,
  validateDesign,
} from '../src/design.js'
import { build } from '../src/solid.js'
import { exportFile } from '../src/export.js'

function valid(d) {
  const mesh = build(d)
  assert.deepEqual(mesh.errors, [])
  assert.ok(mesh.closed)
  assert.ok(mesh.volume > 0)
  return mesh
}

test('continuous nonuniform lattice has one address per shared face', () => {
  const d = preset(),
    [x, y, z] = d.sizes.map((s) => s.length),
    all = faces(d)
  assert.equal(all.length, (x + 1) * y * z + (y + 1) * z * x + (z + 1) * x * y)
  assert.equal(new Set(all.map((f) => f.key)).size, all.length)
  const m = valid(d)
  assert.equal(m.shells.length, 1)
  assert.deepEqual(
    m.sockets.map((s) => s.cx),
    [14, 42, 70, 98, 126],
  )
})

test('splitting any axis preserves material until the new face is enabled', () => {
  const d = preset(),
    initial = valid(d)
  for (let a = 0; a < 3; a++) {
    const [first, ...rest] = d.sizes[a]
    const split = repartition(d, a, [first * 0.35, first * 0.65, ...rest])
    assert.ok(Math.abs(valid(split).volume - initial.volume) < 1e-5)
    const merged = repartition(split, a, d.sizes[a])
    assert.deepEqual(new Set(merged.panels), new Set(d.panels))
  }
})

test('28 mm footprint accepts narrow cells when their bottom faces support the entire slot', () => {
  let d = preset('base')
  d.sizes = [[28], [28], [6.4]]
  const m = valid(d)
  assert.equal(m.sockets.length, 1)
  d = repartition(d, 0, [9, 19])
  assert.equal(valid(d).sockets.length, 1)
  d.panels.pop()
  assert.throws(() => exportFile(build(d), 'stl'))
  d = preset('base')
  for (const sizes of [
    [[27.99], [56], [30]],
    [[56], [27.99], [30]],
    [[56], [56], [6.39]],
  ]) {
    assert.ok(build({ ...d, sizes }).errors.length)
  }
})

test('original square-edged bracket layout has two bodies and six inward-facing slots', () => {
  const d = preset('brackets'),
    m = valid(d)
  assert.deepEqual(d.sizes.map(sum), [126, 86, 34.4])
  assert.equal(m.shells.length, 2)
  assert.deepEqual(
    m.sockets.map((s) => [s.cx, s.cy, s.entry]),
    [
      [21, 15, 35],
      [105, 15, 91],
      [21, 43, 35],
      [105, 43, 91],
      [21, 71, 35],
      [105, 71, 91],
    ],
  )
  assert.ok(Math.abs(m.shells[0].volume - m.shells[1].volume) < 1e-5)
  d.panels.push(faceKey(2, 0, 2, 1))
  assert.ok(build(d).errors.length)
})

test('slot mouth, detents, internal head clearance and roof are on the mounting side', () => {
  const d = preset('base')
  d.sizes = [[28], [28], [10]]
  const m = valid(d)
  // Ray in +Y through the mouth. Measure the first closed end of the pocket.
  function firstY(x, z) {
    let first = Infinity
    for (const tri of m.triangles) {
      const [a, b, c] = tri.map((i) => m.vertices[i])
      const det = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])
      if (Math.abs(det) < 1e-9) continue
      const u = ((x - a[0]) * (c[2] - a[2]) - (z - a[2]) * (c[0] - a[0])) / det
      const v = ((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])) / det
      if (u >= 0 && v >= 0 && u + v <= 1)
        first = Math.min(first, a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]))
    }
    return first
  }
  assert.ok(firstY(14, 0.2) > 21.5)
  assert.ok(firstY(14, 4.14) > 24)
  assert.equal(firstY(14, 4.16), 0)
  assert.equal(firstY(23, 0.2), 0)
  assert.ok(firstY(23, 4) > 14)
  assert.ok(firstY(24, 4) > 4 && firstY(24, 4) < 10)
})

test('STL, STEP and 3MF preserve disconnected solids and enclosed voids', () => {
  const d = preset('base')
  d.panels = faces(d).map((f) => f.key)
  const m = valid(d)
  assert.deepEqual(m.shells.map((s) => Math.sign(s.volume)).sort(), [-1, 1])
  assert.match(strFromU8(exportFile(m, 'step')), /BREP_WITH_VOIDS/)
  for (const [mesh, count] of [
    [m, 1],
    [valid(preset('brackets')), 2],
  ]) {
    const stl = exportFile(mesh, 'stl')
    assert.equal(
      new DataView(stl.buffer).getUint32(80, true),
      mesh.triangles.length,
    )
    assert.equal(stl.length, 84 + mesh.triangles.length * 50)
    const zip = unzipSync(exportFile(mesh, '3mf')),
      model = strFromU8(zip['3D/3dmodel.model'])
    assert.match(model, /unit="millimeter"/)
    assert.equal((model.match(/<object id=/g) || []).length, count)
    assert.equal(
      (model.match(/<triangle /g) || []).length,
      mesh.triangles.length,
    )
    assert.ok(zip['_rels/.rels'] && zip['[Content_Types].xml'])
  }
})

test('invalid design inputs and an empty edit cannot create an export', () => {
  const d = preset()
  assert.throws(() => validateDesign({ ...d, sizes: [[NaN], [28], [28]] }))
  assert.throws(() => validateDesign({ ...d, panels: ['2/99/0/0'] }))
  assert.throws(() => validateDesign({ ...d, wall: -1 }))
  assert.throws(() => exportFile(build({ ...d, panels: [] }), '3mf'))
})
