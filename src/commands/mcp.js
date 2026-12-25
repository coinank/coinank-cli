import { InvalidArgumentError } from 'commander'

function parsePort(value) {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new InvalidArgumentError('Must be a number from 1024 to 65535.')
  }
  return port
}

export function registerMcp(program) {
  program
    .command('mcp')
    .description('Start the MCP server that lets AI clients control a K-line Pro chart open on this computer')
    .option('-p, --port <port>', 'Local bridge port (default: 17891, env: COINANK_MCP_BRIDGE_PORT)', parsePort)
    .option('--debug', 'Log diagnostics to stderr (env: COINANK_MCP_DEBUG=1)')
    .action(async (opts) => {
      const { startMcpServer } = await import('../mcp/server.js')
      await startMcpServer(opts)
    })
}
