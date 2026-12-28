/** Resources that describe the chart workspace. */

import { INDICATOR_NAME_MAP, INDICATOR_NAME_BY_TYPE } from './indicatorNames.js'

const SCRIPTING_GUIDE = `# CoinAnk K-line Pro Scripting Guide (Indicator Beta JS + Pine Transpiler)

## 1. Header & Pane Placement
Every CoinAnk JS indicator starts with an annotation:
\`\`\`javascript
// @indicator("My Orderflow Indicator", pane="sub")
// @data oi, funding, cvd, footprint
\`\`\`
- \`pane="main"\` overlays on the main K-line chart.
- \`pane="sub"\` renders in its own oscillator sub-pane.

Pine Script v5 indicators (\`//@version=5\`, \`indicator(...)\`) can be mounted directly via \`prochart_apply_script\`, which transpiles them.

## 2. Built-in OHLCV Series & Runtime Helpers
- Chronological arrays: \`open\`, \`high\`, \`low\`, \`close\`, \`volume\`, \`time\` (epoch ms).
- History lookup: \`ref(source, barsAgo)\`, missing value sentinel \`na\` (\`NaN\`). Always guard with \`Number.isFinite(v)\`.
- Technical helpers: \`sma(src, len)\`, \`ema(src, len)\`, \`rma(src, len)\`, \`wma(src, len)\`, \`rsi(src, len)\`, \`atr(len)\`, \`stdev(src, len)\`, \`highest(src, len)\`, \`lowest(src, len)\`, \`crossover(a, b)\`, \`crossunder(a, b)\`, \`change(src, len)\`.
- Inputs: \`input.int(14, "Length")\`, \`input.float(2.0, "Mult")\`, \`input.bool(true, "Show")\`, \`input.string("ema", "Mode")\`.
- Multi-timeframe / cross-symbol: \`request.security(symbol, timeframe, ({ open, high, low, close, volume }) => expr, { lookahead: barmerge.lookahead_off })\`.

## 3. Exclusive CoinAnk Derivatives, Orderflow, Footprint & Options Series
Auto-subscribed whenever referenced or declared via \`// @data ...\`:
- **Derivatives**: \`series.oi\`, \`series.oiDelta\`, \`series.funding\`, \`series.fundingOiWeight\`, \`series.fundingVolWeight\`, \`series.cvd\`, \`series.liqSymbol\`, \`series.liqBasecoin\`
- **Orderbook Walls**: \`series.obImbalance\`, \`series.bidWall\`, \`series.askWall\`
- **Hyperliquid Whale Flow**: \`series.whaleNetFlow\`, \`series.whaleBuyUsd\`, \`series.whaleSellUsd\`, \`series.whaleLongShortRatio\`, \`series.whaleCount\`
- **Footprint Orderflow**: \`series.fpPoc\`, \`series.fpVah\`, \`series.fpVal\`, \`series.fpDelta\`, \`series.fpBuyVol\`, \`series.fpSellVol\`, \`series.fpTotalVol\`, \`series.fpRows\`, \`series.footprint[i]\`
- **Options GEX / Max Pain**: \`series.gexFlip\`, \`series.callWall\`, \`series.putWall\`, \`series.maxPain\` (safely \`NaN\` on unsupported markets)

## 4. Plotting & Dynamic Drawing Objects
- \`plot(arr, "Title", "#2962ff", { lineWidth: 2 })\`
- \`plotBar(arr, "Hist", "#26a69a", "#ef5350")\`
- \`hline(0, "Zero", "#787b86")\`
- \`fill(p1, p2, "rgba(41,98,255,0.12)")\`
- \`plotshape(condArr, { shape: "triangleup", location: "belowbar", color: "#26a69a", text: "BUY" })\`
- \`bgcolor(condArr, "rgba(239,83,80,0.12)")\`, \`barcolor(colorArr)\`
- Dynamic objects: \`line.new(...)\`, \`box.new(...)\`, \`label.new(...)\`, \`table.new(position.top_right, cols, rows)\`
- Pine Script only: \`tile.table(...)\` and \`tile.chart(...)\` show up to 3 tables or charts in the Pine Tiles panel below the chart

## 5. Sandbox Limits
- Max 64 plots (including \`display.none\` plots, which stay in plot order with \`hidden: true\` in MCP test results so \`plot_N\` numbering matches TradingView), 64 hlines, 64 fills, 8 barcolor layers, 64 shape series, 16 bgcolors, 200 lines/boxes/labels, 4 tables (64 cells each).
- No DOM, network, storage, or Node host APIs; runs inside an isolated Web Worker.
`

function buildIndicatorsGuide() {
  const groups = {
    'Main Chart Overlays (300-399)': [],
    'Orderflow & Liquidity Overlays (400-499)': [],
    'Derivatives & VIP Sub-Panes (200-299)': [],
    'Technical Oscillators & Volume Sub-Panes (1-99)': [],
  }

  const entries = Object.entries(INDICATOR_NAME_BY_TYPE)
    .map(([idStr, name]) => ({ id: Number(idStr), name }))
    .sort((a, b) => a.id - b.id)

  for (const item of entries) {
    const line = `- \`${item.name}\` (indexType: \`${item.id}\`)`
    if (item.id >= 300 && item.id <= 399) groups['Main Chart Overlays (300-399)'].push(line)
    else if (item.id >= 400 && item.id <= 499) groups['Orderflow & Liquidity Overlays (400-499)'].push(line)
    else if (item.id >= 200 && item.id <= 299) groups['Derivatives & VIP Sub-Panes (200-299)'].push(line)
    else groups['Technical Oscillators & Volume Sub-Panes (1-99)'].push(line)
  }

  const sections = [
    '# CoinAnk K-line Pro Built-in Indicator Catalog',
    '',
    'Pass either the friendly name (e.g. `cvd`, `oi`, `footprint`, `order_walls`, `liq_heatmap`, `rsi`, `vwap`) or numeric `indexType` to `prochart_manage_indicators`.',
    '',
    `Total canonical indicators: **${entries.length}** (with ${Object.keys(INDICATOR_NAME_MAP).length} multilingual aliases).`,
    '',
  ]
  for (const [title, lines] of Object.entries(groups)) {
    sections.push(`## ${title}`, '', ...lines, '')
  }
  return sections.join('\n')
}

export function createWorkspaceResources({ bridge }) {
  const indicatorsGuide = buildIndicatorsGuide()

  return [
    {
      uri: 'coinank://guide/scripting',
      name: 'CoinAnk K-line Pro Scripting Guide',
      description: 'Reference for writing Indicator Beta JS and Pine Script indicators using CoinAnk exclusive derivatives, footprint, orderbook walls, and options GEX series.',
      mimeType: 'text/markdown',
      read: () => SCRIPTING_GUIDE,
    },
    {
      uri: 'coinank://guide/indicators',
      name: 'CoinAnk K-line Pro Indicator Catalog',
      description: 'Complete catalog of built-in technical, derivatives, orderflow, footprint, heatmap, and liquidity indicators with canonical names and numeric indexType IDs.',
      mimeType: 'text/markdown',
      read: () => indicatorsGuide,
    },
    {
      uri: 'coinank://workspace/bridge-status',
      name: 'Live ProChart Bridge Status',
      description: 'Current loopback workspace bridge status, listening port, connected ProChart tabs, and activation instructions.',
      mimeType: 'application/json',
      read: async () => {
        const status = typeof bridge.getStatusAsync === 'function'
          ? await bridge.getStatusAsync()
          : bridge.getStatus()
        return JSON.stringify({
          ...status,
          activation: {
            queryParam: '?mcpBridge=1',
            localStorage: "localStorage.setItem('coinank_mcp_bridge', '1')",
            customPortParam: '?mcpBridge=1&mcpPort=17891',
          },
        }, null, 2)
      },
    },
  ]
}
