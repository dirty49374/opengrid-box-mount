import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { AXES, faces, sum, tangentAxes } from './design.js'

const V = (p) => new T.Vector3(...p)
const ns = 'http://www.w3.org/2000/svg'
const colors = ['#ac6149', '#438567', '#477da4']
function svg(parent, tag, attrs, text) {
  const el = document.createElementNS(ns, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function dispose(group) {
  for (const child of [...group.children]) {
    child.geometry?.dispose()
    if (!child.userData.shared) child.material?.dispose()
    group.remove(child)
  }
}

export class View {
  constructor(toggle) {
    this.toggle = toggle
    this.canvas = document.querySelector('#viewport')
    this.drawing = document.querySelector('#drawing')
    this.renderer = new T.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
    })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    this.scene = new T.Scene()
    this.camera = new T.OrthographicCamera(-100, 100, 100, -100, 0.1, 10000)
    this.camera.up.set(0, 0, 1)
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.minZoom = 0.12
    this.controls.maxZoom = 24
    this.controls.addEventListener('change', () => this.draw())
    this.scene.add(new T.HemisphereLight(0xf9fff3, 0xa8bdb2, 2.25))
    this.light = new T.DirectionalLight(0xfff5dd, 2.25)
    this.light.castShadow = true
    this.light.shadow.mapSize.set(1024, 1024)
    this.light.shadow.normalBias = 0.12
    this.scene.add(this.light, this.light.target)
    this.stock = new T.Group()
    this.picks = new T.Group()
    this.ground = new T.Group()
    this.scene.add(this.stock, this.picks, this.ground)
    this.highlight = new T.Mesh(
      new T.BufferGeometry(),
      new T.MeshBasicMaterial({
        color: 0xf49d59,
        side: T.DoubleSide,
        transparent: true,
        opacity: 0.7,
        depthTest: false,
        depthWrite: false,
      }),
    )
    this.highlight.renderOrder = 8
    this.highlight.visible = false
    this.scene.add(this.highlight)
    this.ray = new T.Raycaster()
    this.plane = 'all'
    this.layer = 0
    this.edit = true
    this.pointerEvents()
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement)
  }
  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    const half = this.span || 100
    this.camera.top = half
    this.camera.bottom = -half
    this.camera.left = (-half * w) / h
    this.camera.right = (half * w) / h
    if (w < h * 1.12) {
      this.camera.left = -half * 1.12
      this.camera.right = half * 1.12
      this.camera.top = (half * 1.12 * h) / w
      this.camera.bottom = -this.camera.top
    }
    this.camera.updateProjectionMatrix()
    this.draw()
  }
  home(bottom = false) {
    const d = this.dims,
      center = V(d.map((x) => x / 2)),
      radius = Math.hypot(...d)
    const direction = bottom ? V([0.06, -0.12, -1]) : V([1, -1.65, 1.1])
    this.controls.target.copy(center)
    this.camera.position
      .copy(center)
      .addScaledVector(direction.normalize(), radius * 3)
    this.camera.zoom = 1
    this.camera.near = radius * 0.001
    this.camera.far = radius * 60
    this.span = radius * 0.51
    this.controls.update()
    this.resize()
  }
  setModel(d, mesh, fit, edit, plane, layer) {
    const old = this.dims
    this.design = d
    this.dims = d.sizes.map(sum)
    const sizeChanged = !old || this.dims.some((v, i) => v !== old[i])
    dispose(this.stock)
    dispose(this.ground)
    if (mesh.triangles.length) {
      const geo = new T.BufferGeometry()
      geo.setAttribute(
        'position',
        new T.Float32BufferAttribute(
          mesh.triangles.flatMap((t) => t.flatMap((i) => mesh.vertices[i])),
          3,
        ),
      )
      geo.computeVertexNormals()
      const body = new T.Mesh(
        geo,
        new T.MeshStandardMaterial({
          color: 0x74aa98,
          roughness: 0.77,
          metalness: 0.03,
          side: T.DoubleSide,
        }),
      )
      body.castShadow = true
      body.receiveShadow = true
      this.body = body
      this.stock.add(body)
      const edges = new T.LineSegments(
        new T.EdgesGeometry(geo, 25),
        new T.LineBasicMaterial({
          color: 0x325c50,
          transparent: true,
          opacity: 0.43,
        }),
      )
      this.stock.add(edges)
    } else this.body = null
    const max = Math.max(...this.dims)
    const spacing = max > 420 ? 56 : 14,
      n = Math.ceil((max * 3) / spacing) * 2
    const grid = new T.GridHelper(n * spacing, n, 0xb8c9b7, 0xc5d1c1)
    grid.rotation.x = Math.PI / 2
    grid.position.z = -0.45
    grid.material.transparent = true
    grid.material.opacity = 0.54
    this.ground.add(grid)
    const shadow = new T.Mesh(
      new T.PlaneGeometry(max * 8, max * 8),
      new T.ShadowMaterial({ opacity: 0.12, depthWrite: false }),
    )
    shadow.position.z = -0.48
    shadow.receiveShadow = true
    this.ground.add(shadow)
    this.light.position.set(max * 0.2, -max, 2.3 * max)
    this.light.target.position.copy(V(this.dims.map((n) => n / 2)))
    Object.assign(this.light.shadow.camera, {
      left: -max,
      right: max,
      top: max,
      bottom: -max,
      near: 0.1,
      far: max * 6,
    })
    this.light.shadow.camera.updateProjectionMatrix()
    this.setFilter(edit, plane, layer)
    if (sizeChanged || fit) this.home()
    else this.draw()
  }
  setFilter(edit, plane, layer) {
    this.edit = edit
    this.plane = plane
    this.layer = layer
    if (!this.design) return
    this.clearHover()
    dispose(this.picks)
    this.guides = []
    this.pickMaterial ??= new T.MeshBasicMaterial({
      side: T.DoubleSide,
      visible: false,
    })
    const isolated = edit && plane !== 'all',
      enabled = new Set(this.design.panels)
    if (this.body) {
      this.body.material.transparent = isolated
      this.body.material.opacity = isolated ? 0.1 : 1
      this.body.material.depthWrite = !isolated
      this.body.castShadow = !isolated
      this.stock.children[1].material.opacity = isolated ? 0.12 : 0.43
    }
    if (edit)
      for (const f of faces(this.design)) {
        if (isolated && (f.a !== Number(plane) || f.p !== layer)) continue
        const [b, c] = tangentAxes(f.a),
          ps = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ].map(([j, k]) => {
            const p = [...f.lo]
            p[b] = j ? f.hi[b] : f.lo[b]
            p[c] = k ? f.hi[c] : f.lo[c]
            return p
          })
        const geo = new T.BufferGeometry()
        geo.setAttribute('position', new T.Float32BufferAttribute(ps.flat(), 3))
        geo.setIndex([0, 1, 2, 0, 2, 3])
        const on = enabled.has(f.key)
        const mat = isolated
          ? new T.MeshBasicMaterial({
              color: on ? 0x438975 : 0xeaf0e6,
              side: T.DoubleSide,
              transparent: true,
              opacity: on ? 0.78 : 0.12,
              depthTest: false,
              depthWrite: false,
            })
          : this.pickMaterial
        const pick = new T.Mesh(geo, mat)
        pick.userData = { f, on, shared: !isolated }
        pick.renderOrder = 3
        this.picks.add(pick)
        if (isolated || f.p === 0 || f.p === this.design.sizes[f.a].length) {
          this.guides.push({ a: f.a, side: f.p === 0 ? -1 : 1, on, points: ps })
        }
      }
    this.draw()
  }
  clearHover() {
    this.highlight.visible = false
    document.querySelector('#hover-label').hidden = true
  }
  hit(e) {
    if (!this.edit) return
    const r = this.canvas.getBoundingClientRect()
    this.ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - r.x) / r.width) * 2 - 1,
        1 - ((e.clientY - r.y) / r.height) * 2,
      ),
      this.camera,
    )
    return this.ray.intersectObjects(this.picks.children, false)[0]?.object
  }
  pointerEvents() {
    let start = null,
      drag = false
    this.canvas.addEventListener('pointerdown', (e) => {
      if (start) {
        drag = true
        return
      }
      start = [e.clientX, e.clientY]
      drag = e.button !== 0
    })
    this.canvas.addEventListener('pointermove', (e) => {
      if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4)
        drag = true
      const hit = drag ? null : this.hit(e)
      if (hit) {
        const { f, on } = hit.userData
        this.highlight.geometry = hit.geometry
        this.highlight.visible = true
        const label = document.querySelector('#hover-label')
        label.hidden = false
        label.textContent =
          AXES[f.a] +
          ' ' +
          f.lo[f.a] +
          ' mm · ' +
          (on ? '클릭하여 면 끄기' : '클릭하여 면 켜기')
      } else this.clearHover()
      this.canvas.style.cursor = drag ? 'grabbing' : hit ? 'pointer' : 'grab'
      this.draw()
    })
    this.canvas.addEventListener('pointerup', (e) => {
      const hit =
        start &&
        !drag &&
        Math.hypot(e.clientX - start[0], e.clientY - start[1]) <= 4
          ? this.hit(e)
          : null
      start = null
      drag = false
      if (hit) this.toggle(hit.userData.f.key)
    })
    this.canvas.addEventListener('pointercancel', () => {
      start = null
      drag = false
      this.clearHover()
      this.draw()
    })
    this.canvas.addEventListener('pointerleave', () => {
      this.clearHover()
      this.draw()
    })
  }
  draw() {
    if (!this.dims) return
    this.ground.visible = this.camera.position.z >= 0
    this.renderer.render(this.scene, this.camera)
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!w || !h) return
    this.drawing.replaceChildren()
    const project = (p) => {
      const v = V(p).project(this.camera)
      return [((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2]
    }
    // Screen-space strokes keep empty selectable faces legible at any pixel ratio.
    if (this.edit && this.guides) {
      const direction = this.camera.getWorldDirection(new T.Vector3()).toArray()
      const paths = [[], []]
      for (const face of this.guides) {
        if (this.plane === 'all' && face.side * direction[face.a] >= 0) continue
        const outline = face.points
          .map((p) =>
            project(p)
              .map((n) => n.toFixed(2))
              .join(' '),
          )
          .join('L')
        paths[Number(face.on)].push('M' + outline + 'Z')
      }
      paths.forEach((outline, on) =>
        svg(this.drawing, 'path', {
          d: outline.join(''),
          fill: 'none',
          stroke: on ? '#2e6655' : '#506c60',
          'stroke-width': on ? 1.1 : 1.3,
          'stroke-dasharray': on ? 'none' : '5 4',
          opacity: on ? 0.58 : 0.72,
        }),
      )
    }
    const [x, y, z] = this.dims,
      offset = Math.max(...this.dims) * 0.08
    const dims = [
      [
        [0, -offset, 0],
        [x, -offset, 0],
        [0, 0, 0],
        [x, 0, 0],
      ],
      [
        [x + offset, 0, 0],
        [x + offset, y, 0],
        [x, 0, 0],
        [x, y, 0],
      ],
      [
        [-offset, y, 0],
        [-offset, y, z],
        [0, y, 0],
        [0, y, z],
      ],
    ]
    dims.forEach((points, a) => {
      const [s, e, c1, c2] = points.map(project)
      if (Math.hypot(e[0] - s[0], e[1] - s[1]) < 32) return
      const g = svg(this.drawing, 'g', {
        stroke: colors[a],
        'stroke-width': 1,
        opacity: 0.84,
      })
      for (const [p, q] of [
        [s, e],
        [s, c1],
        [e, c2],
      ])
        svg(g, 'line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1] })
      for (const p of [s, e])
        svg(g, 'circle', { cx: p[0], cy: p[1], r: 1.9, fill: colors[a] })
      let angle = (Math.atan2(e[1] - s[1], e[0] - s[0]) * 180) / Math.PI
      if (angle > 90) angle -= 180
      if (angle < -90) angle += 180
      const g2 = svg(this.drawing, 'g', {
        transform:
          'translate(' +
          (s[0] + e[0]) / 2 +
          ' ' +
          (s[1] + e[1]) / 2 +
          ') rotate(' +
          angle +
          ')',
      })
      svg(
        g2,
        'text',
        {
          'text-anchor': 'middle',
          y: -4,
          fill: colors[a],
          'font-size': 11,
          'font-family': 'ui-monospace, monospace',
          'paint-order': 'stroke',
          stroke: '#eef3eb',
          'stroke-width': 3,
        },
        AXES[a] + ' ' + this.dims[a],
      )
    })
    const origin = project([0, 0, 0]),
      scale = (this.camera.zoom * h) / (this.camera.top - this.camera.bottom)
    const g = svg(this.drawing, 'g', {
      transform: 'translate(' + (w - 46) + ' ' + (h - 38) + ')',
    })
    for (let a = 0; a < 3; a++) {
      const p = [0, 0, 0]
      p[a] = 1
      const q = project(p),
        dx = ((q[0] - origin[0]) * 21) / scale,
        dy = ((q[1] - origin[1]) * 21) / scale
      svg(g, 'line', {
        x1: 0,
        y1: 0,
        x2: dx,
        y2: dy,
        stroke: colors[a],
        'stroke-width': 2,
      })
      svg(
        g,
        'text',
        {
          x: dx * 1.35,
          y: dy * 1.35 + 3,
          fill: colors[a],
          'text-anchor': 'middle',
          'font-family': 'ui-monospace, monospace',
          'font-size': 10,
        },
        AXES[a],
      )
    }
  }
}
