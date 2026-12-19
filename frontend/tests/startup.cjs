const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const { iniciarServidor } = require('./wiki-servidor.cjs')
const base = 'http://127.0.0.1:5173'
const api = 'https://backend.invalid'
const json = data => ({ status: 200, json: data })
const ok = json({ status: 'ok' })
const html = { status: 200, contentType: 'text/html', body: '<html>Loading</html>' }

async function run() {
  process.env.VITE_API_URL = api
  const server = await iniciarServidor()
  const browser = await chromium.launch({ args: ['--no-sandbox'] })
  try {
    async function scenario({ session = 'guest', path = '/login', mobile = false, health = [ok], profile = [], local = false }) {
      const page = await browser.newPage({ viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 800 } })
      page.setDefaultTimeout(12000)
      page.on('pageerror', e => console.error(e.message))
      const calls = { health: 0, profile: 0, firebase: 0, writes: 0, public: 0 }
      let pendingResolve
      const pending = new Promise(resolve => { pendingResolve = resolve })
      await page.clock.install()
      await page.route('**/*', async route => {
        const req = route.request()
        const url = new URL(req.url())
        if (url.pathname === '/src/lib/firebase.ts') {
          calls.firebase++
          return route.fulfill({ contentType: 'application/javascript', body: `
            const mode = '${session}'
            const user = mode === 'user' ? { uid:'test', getIdToken:async()=> 'session' } : null
            if (user) localStorage.setItem('pdv:tema:test','escuro')
            export const db = {}, app = {}
            export const auth = { currentUser:user, onAuthStateChanged(next, error) {
              let live = true
              queueMicrotask(() => { if (live) mode === 'error' ? error(new Error()) : next(user) })
              return () => { live = false }
            }}
          ` })
        }
        if (local && url.pathname === '/src/lib/startup.ts') {
          const response = await route.fetch()
          return route.fulfill({ response, body: (await response.text()).replaceAll(api, '') })
        }
        if (url.origin === base) return route.continue()
        if (url.origin !== api) return route.abort()
        const headers = { 'access-control-allow-origin': base, 'access-control-allow-headers': 'Authorization, Content-Type, Cache-Control, Pragma',
          'access-control-allow-methods': 'GET,POST,OPTIONS' }
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
        let answer
        if (url.pathname === '/health') {
          assert.ok(url.searchParams.has('t'))
          assert.equal(req.headers().authorization, undefined)
          answer = health[calls.health++] ?? health.at(-1)
        } else if (url.pathname === '/api/auth/me') {
          answer = profile[calls.profile++] ?? json({ uid: 'test', restaurantId: null, perfil: null })
        } else if (url.pathname.startsWith('/api/publico/')) {
          calls.public++
          answer = json({ restauranteNome: 'Café', categorias: [], produtos: [] })
        } else if (req.method() === 'POST') {
          calls.writes++
          answer = { status: 504 }
        } else return route.abort()
        if (answer === 'pending') return pendingResolve()
        if (answer === 'offline') return route.abort()
        return route.fulfill({ ...answer, headers })
      })
      await page.goto(base + path)
      return { page, calls, pending }
    }

    for (const local of [false, true]) {
      const { page, calls } = await scenario({ local })
      await page.getByRole('button', { name: 'Entrar', exact: true }).waitFor()
      await page.clock.fastForward(60000)
      assert.equal(calls.health, local ? 0 : 1)
      assert.equal(calls.profile, 0)
      await page.close()
    }
    console.log('PASS servidor quente, StrictMode, sem polling e proxy local')
    {
      const { page, calls } = await scenario({ session: 'user', mobile: true,
        health: [html, { status: 503 }, json({ status: 'starting' }),
          { status: 200, contentType: 'text/plain', body: '{"status":"ok"}' }, 'offline', ok] })
      await page.getByText('Validando acesso…').waitFor()
      assert.equal(calls.profile, 0)
      assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark') && document.body.scrollWidth <= 320))
      await page.getByText('Bem-vindo!').waitFor({ timeout: 30000 })
      assert.equal(calls.health, 6)
      assert.equal(calls.profile, 1)
      await page.close()
    }
    console.log('PASS despertar lento, HTML, 503, JSON incorreto, MIME, rede, tema escuro e mobile')
    {
      const { page, calls } = await scenario({ health: ['pending', ok] })
      await page.getByText('Sem sessão ativa').waitFor()
      await page.clock.fastForward(180001)
      await page.getByRole('button', { name: 'Tentar novamente' }).click()
      await page.getByRole('button', { name: 'Entrar', exact: true }).waitFor()
      assert.equal(calls.health, 2)
      await page.close()
    }
    console.log('PASS limite de 180 s com relógio virtual e reinício')
    {
      const { page } = await scenario({ session: 'error' })
      await page.getByText(/Firebase indisponível/).waitFor()
      await page.close()
    }
    {
      const { page, calls, pending } = await scenario({ session: 'user', profile: [html, { status: 502 }, { status: 503 }, { status: 504 }, 'offline', 'pending'] })
      for (let i = 0; i < 6; i++) {
        if (i === 5) {
          await Promise.race([pending, page.waitForTimeout(5000)])
          assert.equal(calls.profile, 6)
          await page.clock.fastForward(31000)
        }
        await page.getByText(/consultar o perfil/).waitFor()
        assert.equal(new URL(page.url()).pathname, '/login')
        await page.getByRole('button', { name: 'Tentar novamente' }).click()
      }
      await page.getByText('Bem-vindo!').waitFor()
      assert.equal(calls.profile, 7)
      const status = await page.evaluate(async () => {
        const { api } = await import('/src/lib/api.ts')
        try { await api('/pagamentos', { method: 'POST', body: {} }) } catch (e) { return e.status }
      })
      assert.equal(status, 504)
      assert.equal(calls.writes, 1)
      await page.close()
    }
    {
      const { page, calls } = await scenario({ session: 'user', path: '/select-restaurant',
        profile: [json({ uid: 'test', restaurantId: 'r', restaurantNome: 'Loja Teste', perfil: { tema: 'claro' } })] })
      await page.getByRole('heading', { name: 'Loja Teste' }).waitFor()
      await page.waitForFunction(() => !document.documentElement.classList.contains('dark'))
      assert.equal(calls.profile, 1)
      await page.close()
    }
    console.log('PASS erro Firebase e /auth/me, retry manual, escrita única')
    {
      const { page, calls } = await scenario({ path: '/m/r/mesa' })
      await page.getByText('Café', { exact: true }).first().waitFor()
      assert.ok(calls.public)
      assert.equal(calls.firebase + calls.health + calls.profile, 0)
      await page.close()
    }
    {
      const { page, calls } = await scenario({ health: ['pending'] })
      await page.getByText('Sem sessão ativa').waitFor()
      const cancelled = page.waitForEvent('requestfailed', req => req.url().includes('/health?'))
      await page.evaluate(() => {
        history.pushState({}, '', '/m/r/mesa')
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
      await cancelled
      await page.getByText('Café', { exact: true }).first().waitFor()
      await page.clock.fastForward(190000)
      assert.equal(calls.health, 1)
      await page.close()
    }
    console.log('PASS QR independente, cancelamento e limpeza na desmontagem')
  } finally {
    await browser.close()
    server.kill()
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
