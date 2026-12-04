import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { createEnvironment } from './environment.js'
import { createCinematic } from './cinematic.js'
import { createAtmospherePass } from './atmosphere.js'
import { createCompileLifecycle } from './runtime.js'
import { createResourceRegistry, createListenerRegistry } from './resources.js'
import { RENDER_DEFAULTS, DEFAULT_PAPER_COLOR } from './render-defaults.js'
import { renderRandom } from './render-random.js'

export const PITCH_DEGREES = 25
export const ROTATION_DEGREES_PER_SECOND = 2
const radians = Math.PI / 180

// Keep the title's visual randomness independent from the game's random stream.
export function randomHour(crypto = globalThis.crypto) {
  if (!crypto?.getRandomValues) return renderRandom() * 24
  return crypto.getRandomValues(new Uint32Array(1))[0] / 0x100000000 * 24
}

export function framingForBounds(size, aspect) {
  // A rotation-invariant cylinder fits every azimuth, including narrow phones.
  // Fit the playable island rather than the distant mountain/cloud backdrop.
  const radius = Math.hypot(size.x, size.z) / 2
  const vertical = size.y * Math.cos(PITCH_DEGREES * radians) + 2 * radius * Math.sin(PITCH_DEGREES * radians)
  const span = Math.max(vertical, 2 * radius / aspect) * 1.12
  return { span, offset: span * (aspect < 1 ? -.04 : -.025) }
}

async function resourceBase(base, fetcher, signal, crypto) {
  const response = await fetcher(new URL('current.json', base), { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`3D版本加载失败：${response.status}`)
  const pointer = await response.json()
  if (pointer.schemaVersion !== 1 || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(pointer.buildId) || pointer.manifest !== `${pointer.buildId}/manifest.json`) throw new Error('3D版本信息无效')
  const manifestResponse = await fetcher(new URL(pointer.manifest, base), { signal, cache: 'no-cache' })
  if (!manifestResponse.ok) throw new Error(`3D清单加载失败：${manifestResponse.status}`)
  const bytes = await manifestResponse.arrayBuffer()
  if (crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
    if (hash !== pointer.manifestSha256) throw new Error('3D清单校验失败')
  }
  const manifest = JSON.parse(new TextDecoder().decode(bytes))
  if (manifest.schemaVersion !== 1 || manifest.buildId !== pointer.buildId || !manifest.files?.['sect_diorama.glb'] || !manifest.files?.['draco/draco_wasm_wrapper.js'] || !manifest.files?.['draco/draco_decoder.wasm']) throw new Error('门派模型或解码器缺失')
  return { url: new URL(`${pointer.buildId}/`, base), buildId: pointer.buildId }
}

/** Decorative, read-only scene. Never mounts the game bridge, HUD or NPCs. */
export function createStartScreen(container, options = {}) {
  const doc = container.ownerDocument, win = doc.defaultView
  const fetcher = options.fetch || win.fetch.bind(win)
  const registry = createResourceRegistry(), listeners = createListenerRegistry()
  const controller = new win.AbortController()
  const hour = options.hour ?? randomHour(win.crypto)
  const state = { status: 'loading', hour, pitch: PITCH_DEGREES, degreesPerSecond: ROTATION_DEGREES_PER_SECOND, rotationDegrees: 0, frames: 0, buildId: null, error: null }
  let renderer, scene, camera, environment, cinematic, atmosphere, compiler, decoder, observer, sun, fill, ambient
  let model, target, modelSize, raf = 0, previousFrame = null, disposed = false
  let azimuth = Math.atan2(10.58, 58.37), width = 0, height = 0
  const timer = win.setTimeout(() => fail(new Error('开场3D场景加载超时')), options.timeoutMs ?? 60000)
  container.dataset.state = 'loading'
  container.classList.remove('scene-ready')

  function positionCamera() {
    const distance = 120
    // Increasing camera azimuth makes the island turn clockwise on screen.
    camera.position.set(target.x + Math.sin(azimuth) * distance, target.y + Math.tan(PITCH_DEGREES * radians) * distance, target.z + Math.cos(azimuth) * distance)
    camera.lookAt(target)
    camera.updateMatrixWorld(true)
  }
  function stop() {
    if (raf) win.cancelAnimationFrame(raf)
    raf = 0; previousFrame = null
  }
  function resize() {
    if (disposed || !renderer || !camera || !modelSize) return
    width = container.clientWidth; height = container.clientHeight
    if (!(width > 0 && height > 0)) { stop(); return }
    const aspect = width / height, { span, offset } = framingForBounds(modelSize, aspect)
    camera.left = -span * aspect / 2; camera.right = span * aspect / 2
    camera.top = span / 2 + offset; camera.bottom = -span / 2 + offset
    camera.updateProjectionMatrix()
    // Bound GPU memory on large/retina displays while preserving CSS dimensions.
    renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, 1.5, Math.sqrt(3000000 / (width * height))))
    renderer.setSize(width, height, false)
    cinematic?.resize(width, height)
    if (state.status === 'ready') { draw(0); schedule() }
  }
  function draw(delta) {
    if (cinematic) { cinematic.setFocus(target); cinematic.render(delta) }
    else renderer.render(scene, camera)
    state.frames++
  }
  function schedule() {
    if (!disposed && state.status === 'ready' && !doc.hidden && width > 0 && height > 0 && !raf) raf = win.requestAnimationFrame(frame)
  }
  function frame(now) {
    raf = 0
    if (disposed || state.status !== 'ready' || doc.hidden) return
    const delta = previousFrame === null ? 0 : Math.max(0, (now - previousFrame) / 1000)
    previousFrame = now
    state.rotationDegrees += ROTATION_DEGREES_PER_SECOND * delta
    azimuth += ROTATION_DEGREES_PER_SECOND * radians * delta
    try {
      positionCamera()
      environment.tick(delta)
      draw(Math.min(delta, .1))
      schedule()
    } catch (error) { fail(error) }
  }
  function cleanup() {
    stop(); win.clearTimeout(timer); controller.abort()
    observer?.disconnect(); observer = null; listeners.dispose()
    compiler?.dispose(); compiler = null
    decoder?.dispose(); decoder = null
    // Restore borrowed source materials before releasing the model's GPU data.
    environment?.dispose(); environment = null
    cinematic?.dispose(); atmosphere?.dispose(); cinematic = atmosphere = null
    registry.dispose()
    for (const light of [sun, fill, ambient]) light?.dispose?.()
    if (renderer) { renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); renderer = null }
    scene?.clear(); scene = camera = model = null
    container.classList.remove('scene-ready')
  }
  function fail(error) {
    if (disposed) return
    state.status = 'fallback'; state.error = String(error?.message || error)
    disposed = true; cleanup(); container.dataset.state = 'fallback'
    console.warn('[StartScreen3D]', state.error)
  }
  function destroy() {
    if (disposed) return
    disposed = true; state.status = 'disposed'; cleanup(); container.dataset.state = 'disposed'
  }

  const loading = (async () => {
    try {
      const base = new URL(options.assetBaseUrl || './assets/sect3d/', doc.baseURI)
      const resource = await resourceBase(base, fetcher, controller.signal, win.crypto)
      if (disposed) return false
      state.buildId = resource.buildId
      const modelUrl = new URL('sect_diorama.glb', resource.url)
      const response = await fetcher(modelUrl, { signal: controller.signal })
      if (!response.ok) throw new Error(`门派模型加载失败：${response.status}`)
      const bytes = await response.arrayBuffer()
      if (disposed) return false
      const parsingDecoder = new DRACOLoader().setDecoderPath(new URL('draco/', resource.url).href).setWorkerLimit(2)
      decoder = parsingDecoder
      let gltf
      try {
        gltf = await new GLTFLoader().setDRACOLoader(parsingDecoder).parseAsync(bytes, resource.url.href)
      } finally {
        // Decoder initialization is not abortable: a worker can be created after
        // cleanup's first dispose. Always release the local loader again here.
        parsingDecoder.dispose()
        if (decoder === parsingDecoder) decoder = null
      }
      for (const root of new Set(gltf.scenes?.length ? gltf.scenes : [gltf.scene])) registry.track(root)
      // A decoder can complete after pagehide/timeout; release that late model too.
      if (disposed) { registry.dispose(); return false }
      model = gltf.scene; model.updateMatrixWorld(true)
      const core = new THREE.Box3()
      model.traverse(node => {
        if (node.userData.category === 'location' && !['gate', 'back_mountain'].includes(node.userData.interactionId)) core.union(new THREE.Box3().setFromObject(node))
        if (node.isMesh) { node.castShadow = true; node.receiveShadow = true }
      })
      if (core.isEmpty()) core.setFromObject(model)
      if (core.isEmpty()) throw new Error('门派模型没有可见建筑')
      modelSize = core.getSize(new THREE.Vector3()); target = core.getCenter(new THREE.Vector3())
      scene = new THREE.Scene()
      camera = new THREE.OrthographicCamera(-60, 60, 40, -40, .1, 500)
      positionCamera()
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false
      renderer.setClearColor('#d5e2dd', 1)
      renderer.domElement.setAttribute('aria-hidden', 'true')
      container.appendChild(renderer.domElement)
      compiler = createCompileLifecycle(renderer, win)
      listeners.listen(renderer.domElement, 'webglcontextlost', event => { event.preventDefault(); fail(new Error('开场3D渲染上下文丢失')) })
      fill = new THREE.HemisphereLight('#dcebf4', '#8c8d82', 1.65)
      ambient = new THREE.AmbientLight('#efdfc9', .2)
      sun = new THREE.DirectionalLight('#ffdfb1', 3)
      sun.position.set(-32, 65, 38); sun.target.position.set(0, 4, -2); sun.castShadow = true
      Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 1, far: 180 })
      sun.shadow.camera.updateProjectionMatrix(); sun.shadow.mapSize.set(2048, 2048)
      sun.shadow.normalBias = .035; sun.shadow.bias = -.00015; sun.shadow.radius = 3
      scene.add(fill, ambient, sun, sun.target, model)
      const api = { metrics: {} }
      environment = createEnvironment({ scene, camera, renderer, sun, fill, ambient, api, volumeClouds: true, exposureOverride: 1,
        onTimeChange: value => cinematic?.setTime(value), onPaperColor: value => cinematic?.setPaperColor(value),
        onCloudHeight: value => atmosphere?.setHeight(value), onCloudSpeed: value => atmosphere?.setSpeed(value), onCloudMotion: value => atmosphere?.setMotion(value) })
      environment.collect(model); environment.setTime(hour)
      try {
        atmosphere = createAtmospherePass(camera, sun, { compact: true })
        atmosphere.setStrength(RENDER_DEFAULTS.shaftStrength); atmosphere.setHeight(4.4)
        atmosphere.setSpeed(api.environment.cloudSpeed); atmosphere.setMotion(api.environment.cloudMotion)
        cinematic = createCinematic(renderer, scene, camera, { compact: true, atmosphere, paperColor: DEFAULT_PAPER_COLOR })
        cinematic.setTime(hour)
      } catch (error) {
        // Keep the model and shared day/night palette if a GPU lacks postprocessing.
        cinematic?.dispose(); atmosphere?.dispose(); cinematic = atmosphere = null
        environment.refreshAtmosphere(false)
      }
      resize()
      if (!await compiler.compile(scene, camera, () => !disposed)) return false
      if (disposed) return false
      try { draw(0) } catch (error) {
        if (!cinematic) throw error
        cinematic.dispose(); atmosphere?.dispose(); cinematic = atmosphere = null
        environment.refreshAtmosphere(false); draw(0)
      }
      if (disposed) return false
      state.status = 'ready'; container.dataset.state = 'ready'
      container.classList.add('scene-ready')
      win.clearTimeout(timer)
      if (win.ResizeObserver) { observer = new win.ResizeObserver(() => { try { resize() } catch (error) { fail(error) } }); observer.observe(container) }
      else listeners.listen(win, 'resize', () => { try { resize() } catch (error) { fail(error) } })
      schedule()
      return true
    } catch (error) { if (!disposed) fail(error); return false }
  })()

  let onCancel
  const cancellation = new Promise(resolve => {
    onCancel = () => resolve(false)
    controller.signal.addEventListener('abort', onCancel, { once: true })
    if (controller.signal.aborted) onCancel()
  })
  const ready = Promise.race([loading, cancellation]).finally(() => controller.signal.removeEventListener('abort', onCancel))

  listeners.listen(doc, 'visibilitychange', () => {
    if (disposed) return
    environment?.setPaused(doc.hidden)
    if (doc.hidden) stop()
    else schedule()
  })
  listeners.listen(win, 'pagehide', destroy)
  return Object.freeze({ ready, destroy, getDiagnostics() {
    return { ...state, disposed, rafActive: Boolean(raf), renderTimestampMs: previousFrame, width, height, resources: registry.snapshot(),
      camera: camera ? { position: camera.position.toArray(), target: target.toArray(), zoom: camera.zoom, azimuthDegrees: azimuth / radians } : null }
  } })
}

function start() {
  const container = document.getElementById('start-scene')
  if (!container || window.startScreenBackground && !window.startScreenBackground.getDiagnostics().disposed) return
  window.startScreenBackground = createStartScreen(container)
}
if (typeof document !== 'undefined') {
  // Leave one paint for the static cover before beginning GPU/model work.
  requestAnimationFrame(() => requestAnimationFrame(start))
  window.addEventListener('pageshow', event => { if (event.persisted) start() })
}
