import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { launchBrowser, workspace, artifact } from '../../scene3d/scripts/test-support.mjs'
import { startTestServer } from '../../scene3d/scripts/test-server.mjs'

const directory = path.join(workspace, '.scene3d-work/start-screen-20261204')
await mkdir(directory, { recursive: true })
const server = await startTestServer({ gameRoot: workspace })
const results = { cases: [], errors: [] }
let browser
const viewports = [
  { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 768, height: 1024 },
  { width: 667, height: 375 }, { width: 568, height: 320 }, { width: 1366, height: 768 },
  { width: 1920, height: 1080 }, { width: 2560, height: 720 },
]
const diagnose = page => page.evaluate(() => window.startScreenBackground.getDiagnostics())
async function open(viewport, { holdModel = false, failModel = false, noWebGL = false } = {}) {
  const context = await browser.createBrowserContext(), page = await context.newPage()
  const errors = [], failed = []
  let held
  await page.setViewport({ ...viewport, deviceScaleFactor: 1 })
  if (noWebGL) await page.evaluateOnNewDocument(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type, ...args) { return /^webgl/.test(type) ? null : original.call(this, type, ...args) }
  })
  await page.setRequestInterception(true)
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.origin !== server.origin && !['data:', 'blob:'].includes(url.protocol)) return void request.abort()
    if (url.pathname.endsWith('/sect_diorama.glb')) {
      if (failModel) return void request.abort()
      if (holdModel) { held = request; return }
    }
    request.continue().catch(() => {})
  })
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => { if (response.status() >= 400) failed.push({ url: response.url(), status: response.status() }) })
  page.on('dialog', dialog => dialog.dismiss())
  await page.goto(`${server.origin}/start-screen-noST.html`, { waitUntil: 'load', timeout: 45000 })
  await page.waitForFunction(() => Boolean(window.startScreenBackground), { timeout: 15000 })
  return { context, page, errors, failed, async release() { assert.ok(held, 'Model request was not held'); await held.continue(); held = null } }
}
async function ready(page) {
  await page.waitForFunction(() => ['ready', 'fallback'].includes(document.getElementById('start-scene').dataset.state), { timeout: 65000 })
  const state = await diagnose(page)
  assert.equal(state.status, 'ready', state.error || 'No first frame')
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => Number(getComputedStyle(document.getElementById('start-scene')).opacity) === 1)
  return state
}
async function geometry(page) {
  return page.evaluate(() => {
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
    const bounded = r => r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
    const title = document.querySelector('.start-brand'), menu = document.querySelector('.menu'), scene = document.getElementById('start-scene')
    const t = rect(title), m = rect(menu), s = rect(scene), f = getComputedStyle(document.querySelector('.frame'))
    return { title: t, menu: m, scene: s, bounded: bounded(t) && bounded(m) && bounded(s),
      overlap: t.x < m.right && m.x < t.right && t.y < m.bottom && m.y < t.bottom,
      titleOverflow: title.scrollWidth > title.clientWidth + 2, bodyOverflow: document.documentElement.scrollWidth > innerWidth,
      background: { image: f.backgroundImage, size: f.backgroundSize, position: f.backgroundPosition },
      titleText: document.querySelector('h1').textContent, authorText: document.querySelector('.start-author').textContent,
      controls: [...menu.querySelectorAll('button')].map(button => {
        const r = rect(button), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return { text: button.textContent, height: r.height, reachable: bounded(r) && (hit === button || button.contains(hit)) }
      }) }
  })
}
async function screenshot(page, name) { await page.screenshot({ path: path.join(directory, `${name}.png`) }) }
async function remountAt(page, hour) {
  return page.evaluate(async hour => {
    const { createStartScreen } = await import('/assets/start-screen3d/entry.mjs?v=20261204')
    window.startScreenBackground.destroy()
    window.startScreenBackground = createStartScreen(document.getElementById('start-scene'), { hour })
    return window.startScreenBackground.ready
  }, hour)
}
try {
  browser = await launchBrowser()
  results.browser = await browser.version()
  for (const viewport of viewports) {
    const name = `${viewport.width}x${viewport.height}`
    const session = await open(viewport, { holdModel: viewport.width === 390 })
    const { page } = session
    try {
      if (viewport.width === 390) {
        await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry => entry.name.includes('manifest.json')))
        // Wait for the held fetch without sleeping or substituting a fake model.
        await page.waitForFunction(() => document.getElementById('start-scene').dataset.state === 'loading')
        const cover = await geometry(page)
        assert.match(cover.background.image, /%E5%BC%80%E5%B1%80%E7%95%8C%E9%9D%A22\.jpg|开局界面2\.jpg/i)
        assert.equal(cover.background.size, 'cover'); assert.equal(cover.background.position, '50% 50%')
        assert.equal(await page.$eval('#start-scene', element => getComputedStyle(element).opacity), '0')
        await screenshot(page, 'loading-cover-portrait')
        await page.click('[data-action="new"]')
        await page.waitForSelector('#new-journey-modal.show')
        await page.type('.name-input', '开场验收')
        await page.click('#btn-next')
        await page.waitForSelector('[data-diff]')
        await page.click('#btn-cancel')
        await session.release()
      }
      const state = await ready(page), layout = await geometry(page)
      assert.ok(layout.bounded && !layout.overlap && !layout.bodyOverflow && !layout.titleOverflow, JSON.stringify(layout))
      assert.equal(layout.titleText, '瀚海归义录'); assert.match(layout.authorText, /姬海棠/)
      assert.ok(layout.controls.every(control => control.reachable && control.height >= 44))
      assert.equal(state.width, viewport.width); assert.equal(state.height, viewport.height)
      const [x, y, z] = state.camera.position, [tx, ty, tz] = state.camera.target
      assert.ok(Math.abs(Math.atan2(y - ty, Math.hypot(x - tx, z - tz)) * 180 / Math.PI - 25) < 1e-8)
      await screenshot(page, name)
      if (viewport.width === 1366) {
        await page.waitForFunction(() => window.startScreenBackground.getDiagnostics().frames > 3)
        const before = await diagnose(page)
        await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1250)))
        const after = await diagnose(page)
        const speed = (after.rotationDegrees - before.rotationDegrees) / ((after.renderTimestampMs - before.renderTimestampMs) / 1000)
        assert.ok(Math.abs(speed - 2) < 1e-8, `Rotation speed was ${speed}`)
        assert.ok(after.camera.azimuthDegrees > before.camera.azimuthDegrees, 'Visible model must rotate clockwise')
        results.speed = speed
        await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, value: true }); document.dispatchEvent(new Event('visibilitychange')) })
        const paused = await diagnose(page)
        assert.equal(paused.rafActive, false)
        await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)))
        assert.equal((await diagnose(page)).frames, paused.frames)
        await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')) })
        await page.waitForFunction(frames => window.startScreenBackground.getDiagnostics().frames > frames, {}, paused.frames)
        for (const [action, expected] of [['load', '重续前缘'], ['difficulty', '武林快报']]) {
          await page.click(`[data-action="${action}"]`)
          assert.match(await page.$eval('.modal-header', element => element.textContent), new RegExp(expected))
          await page.click('#btn-cancel')
        }
        assert.ok(await remountAt(page, 14)); await ready(page); await screenshot(page, 'day-desktop')
        assert.ok(await remountAt(page, 0)); await ready(page); await screenshot(page, 'night-desktop')
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
        const disposed = await diagnose(page)
        assert.equal(disposed.resources.resources, 0); assert.equal(disposed.rafActive, false)
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
        const returned = await ready(page)
        assert.notEqual(returned.hour, 0)
        results.lifecycle = { disposed, returned }
        await page.$eval('#start-scene canvas', canvas => canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })))
        assert.equal((await diagnose(page)).status, 'fallback')
        assert.equal((await diagnose(page)).resources.resources, 0)
        await screenshot(page, 'context-loss-cover')
      }
      assert.deepEqual(session.errors, []); assert.deepEqual(session.failed, [])
      results.cases.push({ name, status: 'PASS', state, layout })
      console.log('PASS', name)
    } finally { await session.context.close() }
  }
  for (const [name, failure] of [['model-failure', { failModel: true }], ['webgl-unavailable', { noWebGL: true }]]) {
    const session = await open({ width: 390, height: 844 }, failure)
    try {
      await session.page.waitForFunction(() => document.getElementById('start-scene').dataset.state === 'fallback', { timeout: 65000 })
      assert.equal((await diagnose(session.page)).resources.resources, 0)
      await session.page.click('[data-action="new"]')
      await session.page.waitForSelector('#new-journey-modal.show')
      await session.page.click('#btn-cancel')
      assert.deepEqual(session.errors, [])
      await screenshot(session.page, name)
      results.cases.push({ name, status: 'PASS', state: await diagnose(session.page) })
      console.log('PASS', name)
    } finally { await session.context.close() }
  }
} catch (error) { results.errors.push(error.stack); console.error(error); process.exitCode = 1 }
finally {
  if (browser) await browser.close()
  await server.close()
  await artifact(directory, 'results.json', results)
  console.log(JSON.stringify({ passed: results.cases.length, errors: results.errors.length, artifactDirectory: directory }))
}
