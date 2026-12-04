import test from 'node:test'
import assert from 'node:assert/strict'
import { OrthographicCamera, Vector3 } from '../../scene3d/node_modules/three/build/three.module.js'
import { framingForBounds, PITCH_DEGREES, randomHour, createStartScreen } from '../../scene3d/src/start-screen.js'

test('framing keeps the settlement in view through a full orbit at phone, square and ultrawide ratios', () => {
  for (const aspect of [320 / 568, 390 / 844, 1, 4 / 3, 16 / 9, 32 / 9]) {
    for (const size of [{ x: 38, y: 13, z: 32 }, { x: 24, y: 40, z: 18 }]) {
      const { span, offset } = framingForBounds(size, aspect)
      const camera = new OrthographicCamera(-span * aspect / 2, span * aspect / 2, span / 2 + offset, -span / 2 + offset, .1, 500)
      for (let degrees = 0; degrees < 360; degrees += 5) {
        const angle = degrees * Math.PI / 180
        camera.position.set(120 * Math.sin(angle), 120 * Math.tan(PITCH_DEGREES * Math.PI / 180), 120 * Math.cos(angle))
        camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true)
        for (const x of [-size.x / 2, size.x / 2]) for (const y of [-size.y / 2, size.y / 2]) for (const z of [-size.z / 2, size.z / 2]) {
          const projected = new Vector3(x, y, z).project(camera)
          assert.ok(Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1, `Cropped settlement at aspect=${aspect}, angle=${degrees}`)
        }
      }
    }
  }
})

test('each entry samples the full 24-hour visual clock without consuming game Math.random', () => {
  const original = Math.random
  Math.random = () => { throw new Error('Game RNG must not be consumed') }
  try {
    assert.equal(randomHour({ getRandomValues(values) { values[0] = 0; return values } }), 0)
    assert.equal(randomHour({ getRandomValues(values) { values[0] = 0x80000000; return values } }), 12)
    assert.ok(randomHour({ getRandomValues(values) { values[0] = 0xffffffff; return values } }) < 24)
  } finally { Math.random = original }
})

function pendingScene(timeoutMs = 10000) {
  const win = Object.assign(new EventTarget(), { AbortController, setTimeout, clearTimeout, crypto: globalThis.crypto })
  const doc = Object.assign(new EventTarget(), { defaultView: win, baseURI: 'http://localhost/' })
  const container = { ownerDocument: doc, dataset: {}, classList: { remove() {} } }
  let signal
  const scene = createStartScreen(container, { hour: 12, timeoutMs, fetch: (_url, options) => {
    signal = options.signal
    // Model/decoder transports can remain pending after being aborted.
    return new Promise(() => {})
  } })
  return { scene, container, get signal() { return signal } }
}

test('destroy settles ready even when the outstanding loader never settles', async () => {
  const fixture = pendingScene()
  fixture.scene.destroy()
  assert.equal(await fixture.scene.ready, false)
  assert.equal(fixture.signal.aborted, true)
  assert.equal(fixture.scene.getDiagnostics().resources.resources, 0)
  assert.equal(fixture.container.dataset.state, 'disposed')
  fixture.scene.destroy()
})

test('timeout settles ready and restores the static cover for an unresponsive loader', async () => {
  const fixture = pendingScene(10)
  assert.equal(await fixture.scene.ready, false)
  assert.equal(fixture.signal.aborted, true)
  assert.equal(fixture.container.dataset.state, 'fallback')
  assert.equal(fixture.scene.getDiagnostics().rafActive, false)
})
