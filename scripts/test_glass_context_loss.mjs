import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * Real runtime lifecycle mock harness for `src/components/liquid-glass/engine.ts`.
 * Tracks every registered event listener, MutationObserver, RAF handle, and setTimeout timer
 * across WebGL context loss and `getGlassEngine()` rebuild cycles.
 */

function createTrackedTarget(name) {
  const listeners = new Map() // key: `${type}|${capture}` -> Set<fn>
  const keyOf = (type, opts) => {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture
    return `${type}|${capture}`
  }
  const add = (type, fn, opts) => {
    const key = keyOf(type, opts)
    let set = listeners.get(key)
    if (!set) listeners.set(key, (set = new Set()))
    set.add(fn)
    if (typeof opts === 'object' && opts?.signal) {
      if (opts.signal.aborted) {
        set.delete(fn)
      } else {
        opts.signal.addEventListener('abort', () => remove(type, fn, opts), { once: true })
      }
    }
  }
  const remove = (type, fn, opts) => {
    const key = keyOf(type, opts)
    const set = listeners.get(key)
    if (!set) return
    set.delete(fn)
    if (set.size === 0) listeners.delete(key)
  }
  const dispatch = (type, event = {}) => {
    const ev = { type, timeStamp: performance.now(), preventDefault() {}, ...event }
    for (const capture of [true, false]) {
      const set = listeners.get(`${type}|${capture}`)
      if (!set) continue
      for (const fn of [...set]) fn(ev)
    }
  }
  const count = () => {
    let total = 0
    for (const set of listeners.values()) total += set.size
    return total
  }
  return {
    name,
    addEventListener: add,
    removeEventListener: remove,
    dispatchEvent: dispatch,
    _listenerCount: count,
    _listeners: listeners,
  }
}

class MockNode {
  constructor(tag = 'DIV') {
    this.tagName = tag
    this.parentElement = null
    this.children = []
    this.style = { translate: '', scale: '', left: '', top: '', width: '', height: '', color: '' }
    this.dataset = {}
    this.offsetWidth = 120
    this.offsetHeight = 48
    this._classes = new Set()
    this.classList = {
      contains: (c) => this._classes.has(c),
      add: (c) => this._classes.add(c),
      remove: (c) => this._classes.delete(c),
    }
  }
  appendChild(child) {
    child.parentElement = this
    this.children.push(child)
    return child
  }
  remove() {
    if (!this.parentElement) return
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this)
    this.parentElement = null
  }
  contains(node) {
    if (node === this) return true
    for (const c of this.children) {
      if (c.contains && c.contains(node)) return true
    }
    return false
  }
  matches() {
    return false
  }
  closest() {
    return null
  }
  compareDocumentPosition() {
    return 0
  }
  getBoundingClientRect() {
    return { left: 10, top: 10, right: 130, bottom: 58, width: 120, height: 48 }
  }
}

class MockElement extends MockNode {}

function createMock2dContext() {
  return {
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    fillStyle: '',
    clearRect() {},
    fillRect() {},
    drawImage() {},
    setTransform() {},
    getImageData(_x, _y, w, h) {
      return { data: new Uint8ClampedArray(Math.max(1, w * h) * 4) }
    },
  }
}

function createMockWebGL2Context() {
  let id = 1
  return {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    LINK_STATUS: 0x8b82,
    COMPILE_STATUS: 0x8b81,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE4: 0x84c4,
    TEXTURE5: 0x84c5,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    SCISSOR_TEST: 0x0c11,
    TRIANGLES: 0x0004,
    createShader: () => ({ id: id++ }),
    shaderSource() {},
    compileShader() {},
    createProgram: () => ({ id: id++ }),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    getAttachedShaders: () => [],
    bindAttribLocation() {},
    useProgram() {},
    createBuffer: () => ({ id: id++ }),
    bindBuffer() {},
    bufferData() {},
    getAttribLocation: () => 0,
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    texParameteri() {},
    createTexture: () => ({ id: id++ }),
    bindTexture() {},
    texImage2D() {},
    generateMipmap() {},
    texStorage2D() {},
    texSubImage2D() {},
    deleteTexture() {},
    activeTexture() {},
    pixelStorei() {},
    createFramebuffer: () => ({ id: id++ }),
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus: () => 0x8cd5,
    getUniformLocation: () => ({ id: id++ }),
    uniform1i() {},
    uniform1f() {},
    uniform2f() {},
    uniform3f() {},
    uniform4f() {},
    viewport() {},
    enable() {},
    disable() {},
    scissor() {},
    drawArrays() {},
    invalidateFramebuffer() {},
  }
}

// Harness state
const createdGlCanvases = []
const activeObservers = new Set()
const pendingRafs = new Map()
const pendingTimers = new Map()
let nextRafId = 1
let nextTimerId = 1
let nowMs = 1000

const windowTarget = createTrackedTarget('window')
const docTarget = createTrackedTarget('document')
const docElTarget = createTrackedTarget('documentElement')
const mediaQueries = new Map()

const documentElement = Object.assign(new MockElement('HTML'), {
  addEventListener: docElTarget.addEventListener,
  removeEventListener: docElTarget.removeEventListener,
  dispatchEvent: docElTarget.dispatchEvent,
  _listenerCount: docElTarget._listenerCount,
})
const body = new MockElement('BODY')

function createMockCanvas() {
  const target = createTrackedTarget('canvas')
  const el = Object.assign(new MockElement('CANVAS'), {
    width: 0,
    height: 0,
    addEventListener: target.addEventListener,
    removeEventListener: target.removeEventListener,
    dispatchEvent: target.dispatchEvent,
    _listenerCount: target._listenerCount,
    getContext(kind) {
      if (kind === 'webgl2') {
        createdGlCanvases.push(el)
        return createMockWebGL2Context()
      }
      if (kind === '2d') return createMock2dContext()
      return null
    },
  })
  return el
}

class MockMutationObserver {
  constructor(cb) {
    this.cb = cb
    this.active = false
    this.targets = []
  }
  observe(target, opts) {
    this.active = true
    this.targets.push({ target, opts })
    activeObservers.add(this)
  }
  disconnect() {
    this.active = false
    activeObservers.delete(this)
  }
  trigger() {
    if (this.active) this.cb([], this)
  }
}

const mockSetTimeout = (fn, ms) => {
  const id = nextTimerId++
  pendingTimers.set(id, { fn, ms })
  return id
}
const mockClearTimeout = (id) => {
  pendingTimers.delete(id)
}
const mockRequestAnimationFrame = (fn) => {
  const id = nextRafId++
  pendingRafs.set(id, fn)
  return id
}
const mockCancelAnimationFrame = (id) => {
  pendingRafs.delete(id)
}

function flushRafFrame(stepMs = 16) {
  nowMs += stepMs
  const batch = [...pendingRafs.entries()]
  pendingRafs.clear()
  for (const [, fn] of batch) fn(nowMs)
  return batch.length
}

function totalMediaListenerCount() {
  let total = 0
  for (const mq of mediaQueries.values()) total += mq._listenerCount()
  return total
}

function totalGlCanvasListenerCount() {
  let total = 0
  for (const c of createdGlCanvases) total += c._listenerCount()
  return total
}

// Install mocks on globalThis before importing engine.ts
globalThis.Node = MockNode
globalThis.Element = MockElement
globalThis.MutationObserver = MockMutationObserver
globalThis.requestAnimationFrame = mockRequestAnimationFrame
globalThis.cancelAnimationFrame = mockCancelAnimationFrame
globalThis.setTimeout = mockSetTimeout
globalThis.clearTimeout = mockClearTimeout
globalThis.performance = { now: () => nowMs }
globalThis.getComputedStyle = () => ({
  backgroundColor: 'rgb(255, 255, 255)',
  colorScheme: 'light',
  color: 'rgb(0, 0, 0)',
  pointerEvents: 'auto',
  translate: 'none',
  zIndex: '0',
})

globalThis.document = {
  hidden: false,
  activeElement: null,
  documentElement,
  body,
  addEventListener: docTarget.addEventListener,
  removeEventListener: docTarget.removeEventListener,
  dispatchEvent: docTarget.dispatchEvent,
  createElement(tag) {
    if (tag === 'canvas') return createMockCanvas()
    return new MockElement(tag.toUpperCase())
  },
}

globalThis.window = {
  devicePixelRatio: 1,
  innerWidth: 1280,
  innerHeight: 800,
  addEventListener: windowTarget.addEventListener,
  removeEventListener: windowTarget.removeEventListener,
  dispatchEvent: windowTarget.dispatchEvent,
  setTimeout: mockSetTimeout,
  clearTimeout: mockClearTimeout,
  matchMedia(query) {
    let mq = mediaQueries.get(query)
    if (!mq) {
      const t = createTrackedTarget(`matchMedia(${query})`)
      mq = {
        media: query,
        matches: false,
        addEventListener: t.addEventListener,
        removeEventListener: t.removeEventListener,
        dispatchEvent: t.dispatchEvent,
        _listenerCount: t._listenerCount,
      }
      mediaQueries.set(query, mq)
    }
    return mq
  },
}

function makeView({ withReflection = false, pull = false } = {}) {
  const host = new MockElement('BUTTON')
  const canvas = createMockCanvas()
  host.appendChild(canvas)
  body.appendChild(host)
  const ctx = canvas.getContext('2d')
  let lostCalls = 0
  let drawnCalls = 0
  const view = {
    canvas,
    ctx,
    dirty: true,
    visible: true,
    pull,
    step: () => false,
    lens: () => ({
      left: 0,
      top: 0,
      width: 120,
      height: 48,
      unit: 0.4,
      cx: 60,
      cy: 24,
      hx: 50,
      hy: 20,
      radius: 20,
      bodyX: 0,
      bevel: 12,
      shadow: 0.2,
      shadowSoftness: 10,
      shadowOffset: 4,
      strength: 1,
      color: [1, 1, 1],
      surface: [1, 1, 1],
      edgeClear: 0.2,
      cursorLight: true,
      screenX: 70,
      screenY: 34,
      refraction: {
        paint() {},
        refract: 8,
        magnify: 0.1,
        dispersion: 0.2,
        blurCenter: 0,
        blurEdge: 0,
        frost: 0,
      },
      reflection: withReflection
        ? {
            paint() {},
            height: 48,
          }
        : undefined,
    }),
    drawn: () => {
      drawnCalls++
    },
    lost: () => {
      lostCalls++
    },
  }
  return {
    view,
    host,
    get lostCalls() {
      return lostCalls
    },
    get drawnCalls() {
      return drawnCalls
    },
  }
}

const { getGlassEngine } = await import('../src/components/liquid-glass/engine.ts')

test('1. Single webglcontextlost cleans up all listeners, MutationObservers, pending RAF, and timers', () => {
  const engine = getGlassEngine()
  assert.ok(engine, 'engine should initialize')
  const glCanvas = createdGlCanvases[createdGlCanvases.length - 1]
  assert.ok(glCanvas, 'glCanvas should be created')

  // Verify active registrations before loss
  assert.equal(windowTarget._listenerCount(), 20, 'expected 20 window listeners on init')
  assert.equal(docElTarget._listenerCount(), 1, 'expected 1 documentElement listener on init')
  assert.equal(docTarget._listenerCount(), 1, 'expected 1 document listener on init')
  assert.equal(totalMediaListenerCount(), 1, 'expected 1 matchMedia listener on init')
  assert.equal(glCanvas._listenerCount(), 1, 'expected 1 glCanvas listener on init')
  assert.equal(activeObservers.size, 2, 'expected 2 active MutationObservers on init')

  const item = makeView({ withReflection: true, pull: true })
  engine.add(item.view)
  assert.equal(pendingRafs.size, 1, 'add() should schedule a RAF')

  // Render first frame so mirrored entry is populated
  flushRafFrame(16)
  assert.equal(item.drawnCalls, 1, 'initial frame should draw view')

  // Trigger a scroll on a sibling box to arm scrolling.timer
  const scroller = new MockElement('DIV')
  windowTarget.dispatchEvent('scroll', { target: scroller })
  assert.ok(pendingTimers.size >= 1, 'scroll beside mirrored glass should arm scrolling.timer')

  // Simulate pointerdown + drag pull so host.style.translate is written
  windowTarget.dispatchEvent('pointerdown', { button: 0, pointerId: 1, clientX: 70, clientY: 34, target: item.host })
  windowTarget.dispatchEvent('pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 180, clientY: 34, target: item.host })
  flushRafFrame(16)
  assert.notEqual(item.host.style.translate, '', 'pull should write host.style.translate before loss')
  assert.equal(pendingRafs.size, 1, 'active pull should have pending RAF scheduled')

  // Trigger WebGL context loss
  glCanvas.dispatchEvent('webglcontextlost')

  assert.equal(item.lostCalls, 1, 'view.lost() should be called once')
  assert.equal(item.host.style.translate, '', 'host.style.translate should be reset on loss')
  assert.equal(item.host.style.scale, '', 'host.style.scale should be reset on loss')
  assert.equal(windowTarget._listenerCount(), 0, 'all window listeners must be removed on context loss')
  assert.equal(docElTarget._listenerCount(), 0, 'documentElement listener must be removed on context loss')
  assert.equal(docTarget._listenerCount(), 0, 'document listener must be removed on context loss')
  assert.equal(totalMediaListenerCount(), 0, 'matchMedia listener must be removed on context loss')
  assert.equal(glCanvas._listenerCount(), 0, 'glCanvas listener must be removed on context loss')
  assert.equal(activeObservers.size, 0, 'all MutationObservers must be disconnected on context loss')
  assert.equal(pendingRafs.size, 0, 'pending RAF must be cancelled on context loss when no drivers exist')
  assert.equal(pendingTimers.size, 0, 'pending timers (scrolling/mirrored) must be cleared on context loss')
})

test('2. Repeated 3x context loss & rebuild cycles keep listener/observer counts constant (1x) and engine functional', () => {
  const lostViews = []
  for (let cycle = 0; cycle < 3; cycle++) {
    const eng = getGlassEngine()
    assert.ok(eng, `cycle ${cycle}: engine should rebuild`)
    const glCanvas = createdGlCanvases[createdGlCanvases.length - 1]
    const item = makeView({ withReflection: true })
    eng.add(item.view)
    flushRafFrame(16)
    glCanvas.dispatchEvent('webglcontextlost')
    lostViews.push(item.view)
  }

  assert.equal(windowTarget._listenerCount(), 0, 'zero window listeners after 3 losses')
  assert.equal(activeObservers.size, 0, 'zero active MutationObservers after 3 losses')
  assert.equal(pendingRafs.size, 0, 'zero pending RAFs after 3 losses')

  // Rebuild 4th engine
  const rebuilt = getGlassEngine()
  assert.ok(rebuilt, '4th engine should initialize cleanly')
  assert.equal(windowTarget._listenerCount(), 20, 'rebuilt engine must have exactly 20 window listeners (1x, not 4x)')
  assert.equal(docElTarget._listenerCount(), 1, 'rebuilt engine must have exactly 1 documentElement listener')
  assert.equal(docTarget._listenerCount(), 1, 'rebuilt engine must have exactly 1 document listener')
  assert.equal(totalMediaListenerCount(), 1, 'rebuilt engine must have exactly 1 matchMedia listener')
  assert.equal(totalGlCanvasListenerCount(), 1, 'only the active glCanvas should have a listener')
  assert.equal(activeObservers.size, 2, 'rebuilt engine must have exactly 2 MutationObservers (1x, not 8x)')

  // Verify old lost views are not mutated by new window resize events
  for (const v of lostViews) v.dirty = false
  const fresh = makeView()
  rebuilt.add(fresh.view)
  flushRafFrame(16)
  assert.equal(fresh.drawnCalls, 1, 'rebuilt engine should draw new views')
  fresh.view.dirty = false

  windowTarget.dispatchEvent('resize')
  assert.equal(fresh.view.dirty, true, 'active view should be invalidated by resize')
  for (const v of lostViews) {
    assert.equal(v.dirty, false, 'old lost views must NOT be invalidated by zombie listeners')
  }

  // Clean up rebuilt engine for next test
  createdGlCanvases[createdGlCanvases.length - 1].dispatchEvent('webglcontextlost')
})

test('3. In-flight drive() callback coasts to completion after context loss and stops cleanly', () => {
  const eng = getGlassEngine()
  assert.ok(eng)
  const glCanvas = createdGlCanvases[createdGlCanvases.length - 1]
  let steps = 0
  eng.drive(() => {
    steps++
    return steps < 2
  })
  assert.equal(pendingRafs.size, 1, 'drive() should schedule main RAF')

  glCanvas.dispatchEvent('webglcontextlost')
  // Main RAF cancelled, coastRaf scheduled
  assert.equal(windowTarget._listenerCount(), 0, 'listeners cleaned up even while coasting')
  assert.equal(activeObservers.size, 0, 'observers disconnected even while coasting')
  assert.equal(pendingRafs.size, 1, 'only coastRaf should remain pending for active driver')

  flushRafFrame(16)
  assert.equal(steps, 1)
  assert.equal(pendingRafs.size, 1, 'coastRaf continues while driver returns true')

  flushRafFrame(16)
  assert.equal(steps, 2)
  assert.equal(pendingRafs.size, 0, 'coastRaf stops cleanly once driver settles')
})

test('4. Duplicate webglcontextlost dispatch is idempotent', () => {
  const eng = getGlassEngine()
  assert.ok(eng)
  const glCanvas = createdGlCanvases[createdGlCanvases.length - 1]
  const item = makeView()
  eng.add(item.view)

  glCanvas.dispatchEvent('webglcontextlost')
  glCanvas.dispatchEvent('webglcontextlost')

  assert.equal(item.lostCalls, 1, 'view.lost() should only fire once even on duplicate loss events')
  assert.equal(windowTarget._listenerCount(), 0)
  assert.equal(activeObservers.size, 0)
  assert.equal(pendingRafs.size, 0)
})
