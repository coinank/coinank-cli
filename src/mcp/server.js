/** Stdio MCP server plus the loopback bridge that K-line Pro connects to. stdout carries JSON-RPC only. */

import { McpServer } from './protocol.js'
import { WorkspaceBridge, DEFAULT_BRIDGE_PORT } from './workspaceBridge.js'
import { createWorkspaceTools } from './workspaceTools.js'
import { createWorkspaceResources } from './workspaceResources.js'

const INSTRUCTIONS = 'The `prochart_*` tools read and control a CoinAnk K-line Pro chart that the user has open on this computer. The user turns this on in K-line Pro: bottom bar > MCP > Enable Local MCP Bridge. These tools cannot place orders. For market data that is not on the chart, use the CoinAnk remote MCP server (https://open-api.coinank.com/mcp, API key required) if it is configured.'

export async function startMcpServer({ port, debug = process.env.COINANK_MCP_DEBUG === '1' } = {}) {
  const onDebug = debug
    ? (...args) => {
      process.stderr.write(`[coinank-mcp] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`)
    }
    : null

  // An empty or zero port would make the system pick a random one, which K-line Pro could never find.
  const bridge = new WorkspaceBridge({
    port: port || Number(process.env.COINANK_MCP_BRIDGE_PORT) || DEFAULT_BRIDGE_PORT,
    onDebug,
  })
  await bridge.start()

  const server = new McpServer({
    instructions: INSTRUCTIONS,
    tools: createWorkspaceTools({ bridge }),
    resources: createWorkspaceResources({ bridge }),
    onDebug,
  })

  let shuttingDown = false
  const shutdown = async () => {
    if (shuttingDown) return
    shuttingDown = true
    await bridge.stop().catch(() => {})
    process.exit(0)
  }

  server.startStdio({ onClose: shutdown })
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
