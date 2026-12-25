import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { readScriptMeta } from '../src/mcp/scriptMeta.js'
import { ALLOWED_BRIDGE_COMMANDS } from '../src/mcp/workspaceBridge.js'

const PORT = 18974
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('serves its tools and drives a connected chart', { timeout: 20_000 }, async (t) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/coinank.js', import.meta.url)), 'mcp'], {
    env: { ...process.env, COINANK_MCP_BRIDGE_PORT: String(PORT), COINANK_MCP_BRIDGE_TOKEN: 'secret' },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const chart = new AbortController()
  t.after(() => { chart.abort(); child.kill() })
  const waiting = new Map()
  let buffer = ''
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) {
      const msg = JSON.parse(buffer.slice(0, i))
      waiting.get(msg.id)?.(msg)
    }
  })
  let id = 0
  const rpc = (method, params = {}) => new Promise((resolve) => {
    waiting.set(++id, resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })

  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.equal(init.result.serverInfo.version, version)
  const { tools } = (await rpc('tools/list')).result
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [...ALLOWED_BRIDGE_COMMANDS].sort())
  const { resources } = (await rpc('resources/list')).result
  assert.equal(resources.length, 3)
  for (const { uri } of resources) {
    assert.ok((await rpc('resources/read', { uri })).result.contents[0].text.length > 50)
  }

  const base = `http://127.0.0.1:${PORT}`
  const headers = { Origin: 'https://coinank.com', 'X-CoinAnk-MCP-Token': 'secret' }
  assert.equal((await fetch(`${base}/events`, { headers: { ...headers, 'X-CoinAnk-MCP-Token': 'wrong' } })).status, 401)
  assert.equal((await fetch(`${base}/health`, { headers: { Origin: 'https://example.com' } })).status, 403)

  const code = '//@version=5\nindicator("My MA", overlay=true)\nplot(close)'
  const call = (args) => rpc('tools/call', { name: 'prochart_apply_script', arguments: args })
  assert.match((await call({ code })).result.content[0].text, /NO_WORKSPACE_CONNECTED/)

  const events = await fetch(`${base}/events?clientId=chart1`, { headers, signal: chart.signal })
  const reader = events.body.getReader()
  const received = (async () => {
    let text = ''
    const decoder = new TextDecoder()
    for (let part; !(part = await reader.read()).done;) {
      text += decoder.decode(part.value, { stream: true })
      const frame = /event: command\ndata: (.*)\n\n/.exec(text)
      if (frame) return JSON.parse(frame[1])
    }
  })()
  const reply = call({ code })
  const { requestId, command, params } = await received
  assert.equal(command, 'prochart_apply_script')
  assert.deepEqual([params.name, params.pane, params.language, params.code], ['My MA', 'main', 'pine', code])
  await fetch(`${base}/result`, { method: 'POST', headers, body: JSON.stringify({ requestId, ok: true, result: { scriptId: 7 } }) })
  const { result } = await reply
  assert.equal(result.isError, false)
  assert.equal(JSON.parse(result.content[0].text).mounted.scriptId, 7)
})

test('reads the script header like the chart page does', () => {
  const pine = '//@version=5\n'
  for (const [code, ...expected] of [
    [`${pine}indicator("My MA", overlay=true)\nplot(close)`, 'pine', 'My MA', 'main'],
    [`${pine}indicator(\n  title = "Osc (fast)",\n  shorttitle = "O",\n  overlay = false)\nplot(close)`, 'pine', 'O', 'sub'],
    [`${pine}indicator("Long", "S", true)\nplot(close)`, 'pine', 'S', 'main'],
    [`${pine}indicator("overlay = true")\nplot(close)`, 'pine', 'overlay = true', 'sub'],
    [`${pine}indicator("A, b" // note)\n , overlay=true)\nplot(close)`, 'pine', 'A, b', 'main'],
    [`${pine}strategy("Strat")\nplot(close)`, 'pine', 'Strat', 'main'],
    [`${pine}strategy("Strat", overlay=false)\nplot(close)`, 'pine', 'Strat', 'sub'],
    ['// @indicator("JS one", pane="main")\nplot(close, "c")', 'js', 'JS one', 'main'],
    ['// @strategy("JS strat")\nplot(close, "c")', 'js', 'JS strat', 'main'],
    ['plot(close, "c")', 'js', 'Custom Script', 'sub'],
    ['', 'js', 'Custom Script', 'sub'],
  ]) {
    const { detectedLanguage, annotation } = readScriptMeta({ code })
    assert.deepEqual([detectedLanguage, annotation.name, annotation.pane], expected, code)
  }
})
