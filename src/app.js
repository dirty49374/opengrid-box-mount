import {
  AXES,
  MIN_BASE,
  preset,
  repartition,
  round,
  sum,
  ticks,
  validateDesign,
} from './design.js'
import { build } from './solid.js'
import { exportFile } from './export.js'
import { View } from './view.js'

const $ = (s) => document.querySelector(s)
const paths = {
  cube: 'M3 7.3 12 2l9 5.3v9.4L12 22l-9-5.3z M3 7.3l9 5.3 9-5.3 M12 12.6V22 M7.5 4.7l9 5.2',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10',
  undo: 'M9 5 4 10l5 5 M5 10h9a5 5 0 0 1 0 10',
  redo: 'm15 5 5 5-5 5 M19 10h-9a5 5 0 0 0 0 10',
  folder: 'M3 7V4h6l3 3h9v3 M3 8v12h16l3-10H5',
  save: 'M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-8h8v8',
  sliders:
    'M3 6h8m5 0h5 M3 12h2m5 0h11 M3 18h10m5 0h3 M11 4v4 M7 10v4 M15 16v4',
  pointer: 'm5 3 14 9-7 1-3 7z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  layers: 'm3 8 9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  fit: 'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5',
  bottom: 'm4 14 8 5 8-5-8-4z M12 2v8 M9 7l3 3 3-3',
  mouse: 'M6 10a6 6 0 0 1 12 0v5a6 6 0 0 1-12 0z M12 4v6',
  export: 'M4 13v7h16v-7 M12 15V3 M8 7l4-4 4 4',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
}
document
  .querySelectorAll('[data-icon]')
  .forEach(
    (el) =>
      (el.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
        paths[el.dataset.icon] +
        '"/></svg>'),
  )

const storage = 'opengrid-box-mount/v1'
let design = preset(),
  axis = 0,
  edit = true,
  mesh,
  view,
  toastTimer
const undo = [],
  redo = []
function notice(s) {
  $('#toast').textContent = s
  $('#toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 3800)
}
try {
  const saved = localStorage.getItem(storage)
  if (saved) {
    const d = JSON.parse(saved)
    validateDesign(d)
    design = d
  }
} catch {
  notice('기본 설계를 열었습니다.')
}
function toggle(key) {
  const next = structuredClone(design),
    keys = new Set(next.panels)
  if (keys.has(key)) keys.delete(key)
  else keys.add(key)
  next.panels = [...keys]
  commit(next)
}
try {
  view = new View(toggle)
} catch {
  $('#stage-error').hidden = false
  $('#stage-error').textContent =
    '3D 보기를 사용하려면 브라우저에서 WebGL 2 하드웨어 가속을 켜세요.'
}
function download(bytes, name, mime) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
function commit(next, fit = false) {
  try {
    validateDesign(next)
  } catch (e) {
    notice(e.message)
    controls()
    return
  }
  if (JSON.stringify(next) === JSON.stringify(design)) {
    controls()
    return
  }
  undo.push(design)
  if (undo.length > 80) undo.shift()
  redo.length = 0
  design = next
  refresh(fit)
}
function history(from, to) {
  if (!from.length) return
  to.push(design)
  design = from.pop()
  refresh()
}
function filterPosition() {
  $('#edit').setAttribute('aria-pressed', edit)
  $('#preview').setAttribute('aria-pressed', !edit)
  $('.plane-tools').hidden = !edit
  $('#legend').hidden = !edit
  $('#interaction').textContent = edit ? '클릭 · 면 전환' : '출력 형상'
  const a = $('#plane').value,
    layer = $('#layer')
  layer.hidden = a === 'all'
  if (!layer.hidden) {
    const value = Math.min(
      Number(layer.value) || 0,
      design.sizes[Number(a)].length,
    )
    layer.replaceChildren(
      ...ticks(design.sizes[Number(a)]).map(
        (p, i) => new Option(AXES[a] + ' = ' + p + ' mm', i),
      ),
    )
    layer.value = value
  }
  return [a, Number(layer.value) || 0]
}
function filter() {
  view?.setFilter(edit, ...filterPosition())
}
function numberField(label, value, onChange) {
  const el = document.createElement('input')
  el.type = 'number'
  el.step = 'any'
  el.min = 1
  el.max = 1000
  el.value = value
  el.ariaLabel = label
  el.addEventListener('change', () => onChange(el.valueAsNumber))
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') el.blur()
  })
  return el
}
function controls() {
  const sizes = design.sizes,
    dims = sizes.map(sum)
  const matches = (kind) =>
    JSON.stringify(design) === JSON.stringify(preset(kind))
  $('#preset').value = ['grid', 'base', 'brackets'].find(matches) || 'custom'
  $('#wall').value = design.wall
  $('#mounting').value = design.mounting
  $('#base').textContent = Math.max(MIN_BASE, design.wall) + ' mm'
  $('#dimensions').replaceChildren(
    ...AXES.map((name, i) => {
      const label = document.createElement('label')
      label.className = 'dim'
      const token = document.createElement('span')
      token.className = 'axis-' + i
      token.textContent = name
      const input = numberField(name + ' 외곽 치수', dims[i], (value) => {
        const next = structuredClone(design)
        const scaled = ticks(sizes[i]).map((v) => round((v * value) / dims[i]))
        next.sizes[i] = scaled.slice(1).map((v, j) => round(v - scaled[j]))
        commit(next)
      })
      label.append(token, input)
      return label
    }),
  )
  $('#axis-tabs').replaceChildren(
    ...AXES.map((name, i) => {
      const b = document.createElement('button')
      b.textContent = name
      b.setAttribute('aria-pressed', i === axis)
      b.onclick = () => {
        axis = i
        controls()
      }
      return b
    }),
  )
  const row = sizes[axis]
  $('#count').textContent = row.length
  $('#cell-count').textContent = sizes.map((s) => s.length).join(' × ') + ' 칸'
  $('#merge').disabled = row.length <= 1
  $('#split').disabled = row.length >= 12 || Math.max(...row) < 2
  $('#cell-sizes').replaceChildren(
    ...row.map((value, i) => {
      const label = document.createElement('label')
      label.className = 'cell-row'
      const name = document.createElement('span')
      name.textContent = AXES[axis] + (i + 1)
      const track = document.createElement('span')
      track.className = 'cell-track'
      const bar = document.createElement('b')
      bar.style.width = (value / Math.max(...row)) * 100 + '%'
      track.append(bar)
      const wrap = document.createElement('span')
      wrap.className = 'number-wrap'
      const field = numberField(name.textContent + ' 구간 길이', value, (v) => {
        const next = structuredClone(design)
        next.sizes[axis][i] = v
        commit(next)
      })
      const mm = document.createElement('span')
      mm.textContent = 'mm'
      wrap.append(field, mm)
      label.append(name, track, wrap)
      return label
    }),
  )
  $('#undo').disabled = !undo.length
  $('#redo').disabled = !redo.length
}
function refresh(fit = false) {
  controls()
  try {
    mesh = build(design)
    const position = filterPosition()
    view?.setModel(design, mesh, fit, edit, ...position)
    const parts = mesh.shells.filter((s) => s.volume > 0).length
    $('#summary').textContent =
      '면 ' +
      design.panels.length +
      '개 · 슬롯 ' +
      (mesh.errors.length ? 0 : mesh.sockets.length) +
      '개 · 부품 ' +
      parts +
      '개'
    const warning = [...mesh.errors]
    if (design.sizes.map(sum).some((v, i) => v > [325, 320, 325][i]))
      warning.push(
        '격자 외곽이 H2D 단일 노즐의 출력 범위 325 × 320 × 325 mm를 넘습니다. 출력할 부품의 배치를 확인하세요.',
      )
    $('#warning').textContent = warning.join(' ')
    $('#warning').hidden = !warning.length
  } catch (e) {
    mesh = null
    $('#warning').textContent = '형상 생성 오류 · ' + e.message
    $('#warning').hidden = false
    $('#summary').textContent = '형상을 확인하세요.'
  }
  document
    .querySelectorAll('[data-format]')
    .forEach((b) => (b.disabled = !mesh || !!mesh.errors.length))
  try {
    localStorage.setItem(storage, JSON.stringify(design))
  } catch {
    /* File downloads work in private browsing. */
  }
}
$('#split').onclick = () => {
  const row = [...design.sizes[axis]],
    idx = row.indexOf(Math.max(...row)),
    half = round(row[idx] / 2)
  row.splice(idx, 1, half, round(row[idx] - half))
  commit(repartition(design, axis, row))
}
$('#merge').onclick = () => {
  const row = [...design.sizes[axis]],
    last = row.pop()
  row[row.length - 1] = round(row.at(-1) + last)
  commit(repartition(design, axis, row))
}
$('#undo').onclick = () => history(undo, redo)
$('#redo').onclick = () => history(redo, undo)
$('#wall').onchange = (e) => commit({ ...design, wall: e.target.valueAsNumber })
$('#mounting').onchange = (e) => commit({ ...design, mounting: e.target.value })
$('#preset').onchange = (e) => {
  const kind = e.target.value
  $('#plane').value = 'all'
  commit(preset(kind), true)
}
$('#plane').onchange = () => {
  $('#layer').value = 0
  filter()
}
$('#layer').onchange = filter
$('#edit').onclick = () => {
  edit = true
  filter()
}
$('#preview').onclick = () => {
  edit = false
  filter()
}
$('#fit').onclick = () => view?.home()
$('#bottom').onclick = () => view?.home(true)
$('#save').onclick = () =>
  download(
    JSON.stringify(design, null, 2),
    'box-mount.json',
    'application/json',
  )
$('#load').onclick = () => $('#file').click()
$('#file').onchange = async (e) => {
  const f = e.target.files[0]
  if (!f) return
  try {
    if (f.size > 1000000) throw Error('설계 파일이 너무 큽니다.')
    const d = JSON.parse(await f.text())
    validateDesign(d)
    commit(d, true)
  } catch (err) {
    notice('설계를 열 수 없습니다. ' + err.message)
  } finally {
    e.target.value = ''
  }
}
document.querySelectorAll('[data-format]').forEach(
  (b) =>
    (b.onclick = () => {
      try {
        const f = b.dataset.format,
          name = 'box-mount-' + design.sizes.map(sum).join('x') + '.' + f
        download(
          exportFile(mesh, f),
          name,
          { '3mf': 'model/3mf', stl: 'model/stl', step: 'application/step' }[f],
        )
        notice(name + ' · 다운로드')
      } catch (err) {
        notice(err.message)
      }
    }),
)
document.addEventListener('keydown', (e) => {
  if (
    !(e.ctrlKey || e.metaKey) ||
    /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)
  )
    return
  if (e.key.toLowerCase() === 'z') {
    e.preventDefault()
    e.shiftKey ? history(redo, undo) : history(undo, redo)
  }
  if (e.key.toLowerCase() === 'y') {
    e.preventDefault()
    history(redo, undo)
  }
})
refresh(true)
