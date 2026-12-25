/** Tools that read and control a live K-line Pro tab over the loopback bridge. */

import { readScriptMeta } from './scriptMeta.js'

export const SUPPORTED_GRID_SIZES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 16]
export const SUPPORTED_DERIVED_OVERLAY_TYPES = ['sma', 'ema', 'wma', 'bb', 'donchian', 'stddev', 'rsi', 'zscore', 'roc', 'macd']
export const SUPPORTED_CHART_STYLES = [
  'candle',
  'bars',
  'hollow',
  'heikin_ashi',
  'line',
  'area',
  'baseline',
  'range',
  'renko',
  'kagi',
  'pnf',
  'line_break',
  'volume_bars',
  'tick_bars',
  'footprint',
  'tpo',
]
export const SUPPORTED_PRICE_SCALE_MODES = ['regular', 'log', 'percent', 'indexed100', 'invert']
export const OPTIONS_SUITE_V2_TABS = Object.freeze(['gex', 'smile', 'term', 'surface', 'payoff', 'flow'])
export const SCREENER_INTERVALS = ['5m', '15m', '1h', '4h', '1d']

export function createWorkspaceTools({ bridge }) {
  return [
    {
      name: 'prochart_get_workspace_state',
      description: 'Inspect the live connected CoinAnk K-line Pro workspace: active layout, grid count, grids (symbol, exchange, productType, interval), mounted main/sub indicators, drawings count, replay state, and live quote.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId (defaults to most recently active tab)' },
          includeDrawings: { type: 'boolean', description: 'Include detailed drawing list per grid', default: false },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_get_workspace_state', {
        includeDrawings: Boolean(args?.includeDrawings),
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_navigate',
      description: 'Control a live CoinAnk ProChart workspace: switch symbol, exchange, productType (SWAP/SPOT), interval, select a specific grid pane (0-15), or change the multi-chart layout grid count (1-9, 12, 16).',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid pane index (0-15, defaults to currently selected grid)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          exchange: { type: 'string', description: 'Exchange name (e.g. Binance, Okex, Bybit, Coinbase)' },
          symbol: { type: 'string', description: 'Trading symbol (e.g. BTCUSDT, ETHUSDT, SOLUSDT)' },
          productType: { type: 'string', enum: ['SWAP', 'SPOT'], description: 'Market type' },
          interval: { type: 'string', description: 'Chart interval (e.g. 1m, 5m, 15m, 1h, 4h, 1d)' },
          gridSize: { type: 'integer', enum: SUPPORTED_GRID_SIZES, minimum: 1, maximum: 16, description: 'Switch multi-chart layout grid count (1-9, 12, 16)' },
          layoutIndex: { type: 'integer', minimum: 0, maximum: 8, description: 'Optional layout arrangement preset index for gridSize' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_navigate', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        exchange: args?.exchange,
        symbol: args?.symbol,
        productType: args?.productType,
        interval: args?.interval,
        gridSize: args?.gridSize,
        layoutIndex: args?.layoutIndex,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_manage_indicators',
      description: 'Add, remove, or toggle visibility of built-in technical, derivatives, and orderflow indicators (by friendly name such as "cvd", "oi", "footprint", "liq_heatmap", "order_walls", "rsi", "vwap" or numeric indexType ID) on a live ProChart grid.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          action: { type: 'string', enum: ['add', 'remove', 'toggle'], description: 'Indicator operation to perform' },
          indicator: { type: 'string', description: 'Single indicator name (e.g. "cvd", "oi", "footprint", "ema", "rsi", "order_walls")' },
          indexType: { type: 'integer', description: 'Optional numeric CoinAnk indicator indexType ID (e.g. 214 for CVD, 400 for Footprint, 427 for Order Walls)' },
          indicators: {
            type: 'array',
            description: 'Optional batch of indicator names or numeric indexType IDs',
            items: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
          },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_manage_indicators', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        action: args?.action,
        indicator: args?.indicator,
        indexType: args?.indexType,
        indicators: args?.indicators,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_add_drawing',
      description: 'Draw an annotation directly onto the live active ProChart canvas: horizontal line, trendline, rectangle zone, long/short position risk-reward box, or anchored VWAP.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['kind'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15 },
          gridId: { type: 'string' },
          kind: {
            type: 'string',
            enum: ['horizontal_line', 'trendline', 'rectangle', 'long_position', 'short_position', 'anchored_vwap'],
            description: 'Drawing type to place on the main K-line chart',
          },
          price: { type: 'number', description: 'Price level (for horizontal_line)' },
          startTime: { type: 'number', description: 'Start timestamp in epoch ms (optional for rectangle/position/anchored_vwap — defaults to recent bars)' },
          endTime: { type: 'number', description: 'End timestamp in epoch ms (for trendline, rectangle, position boxes)' },
          startPrice: { type: 'number', description: 'Start price (for trendline) or top/bottom corner price (for rectangle)' },
          endPrice: { type: 'number', description: 'End price (for trendline) or opposite corner price (for rectangle)' },
          lowPrice: { type: 'number', description: 'Zone lower bound price (alias for rectangle)' },
          highPrice: { type: 'number', description: 'Zone upper bound price (alias for rectangle)' },
          entryPrice: { type: 'number', description: 'Entry price (for long_position / short_position)' },
          stopLoss: { type: 'number', description: 'Stop loss price (for long_position / short_position)' },
          takeProfit: { type: 'number', description: 'Take profit price (for long_position / short_position)' },
          label: { type: 'string', description: 'Optional text label displayed on the drawing' },
          color: { type: 'string', description: 'Optional hex color (e.g. #2962ff, #ef5350, #26a69a)' },
          lineWidth: { type: 'number', minimum: 1, maximum: 6, default: 2 },
          uid: { type: 'string', description: 'Optional custom drawing UID for idempotent updates' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_add_drawing', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        kind: args?.kind,
        price: args?.price,
        startTime: args?.startTime,
        endTime: args?.endTime,
        startPrice: args?.startPrice,
        endPrice: args?.endPrice,
        lowPrice: args?.lowPrice,
        highPrice: args?.highPrice,
        entryPrice: args?.entryPrice,
        stopLoss: args?.stopLoss,
        takeProfit: args?.takeProfit,
        label: args?.label,
        color: args?.color,
        lineWidth: args?.lineWidth,
        uid: args?.uid,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_apply_script',
      description: 'Save a script (Pine Script is transpiled and validated by the chart page), execute in the sandboxed Web Worker, and mount a custom indicator directly onto the live ProChart pane.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['code'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15 },
          gridId: { type: 'string' },
          name: { type: 'string', description: 'Optional indicator display name' },
          code: { type: 'string', description: 'Pine Script or CoinAnk Indicator Beta JS source code' },
          language: { type: 'string', enum: ['auto', 'pine', 'js'], default: 'auto' },
          pane: { type: 'string', enum: ['main', 'sub'], description: 'Override pane placement (main overlay or sub pane)' },
          inputs: { type: 'object', description: 'Optional input parameter overrides' },
        },
      },
      handler: async (args) => {
        const script = readScriptMeta({ code: args?.code, language: args?.language })
        const mounted = await bridge.sendCommand('prochart_apply_script', {
          gridIndex: args?.gridIndex,
          gridId: args?.gridId,
          name: args?.name || script.annotation.name || 'MCP Script',
          code: args.code,
          language: script.detectedLanguage,
          pane: args?.pane || script.annotation.pane || 'sub',
          inputs: args?.inputs || {},
        }, { clientId: args?.clientId })
        return {
          ok: true,
          detectedLanguage: script.detectedLanguage,
          mounted,
        }
      },
    },
    {
      name: 'prochart_create_alert_draft',
      description: 'Open and prefill CoinAnk K-line Pro\'s 7x24 cloud alert modal with a price, channel/zone, orderflow signal, or trendline condition draft for user review (never silently saves without user confirmation).',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['kind'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15 },
          gridId: { type: 'string' },
          symbol: { type: 'string', description: 'Optional target symbol matching a grid' },
          exchange: { type: 'string', description: 'Optional exchange name' },
          productType: { type: 'string', enum: ['SWAP', 'SPOT'] },
          kind: { type: 'string', enum: ['price', 'channel', 'orderflow', 'trendline'], description: 'Alert condition kind' },
          price: { type: 'number', description: 'Target trigger price (for price or optional reference for orderflow)' },
          op: { type: 'string', description: 'Condition operator: CROSS, GREATER, LESS (for price) or ENTER_CHANNEL, EXIT_CHANNEL (for channel)' },
          low: { type: 'number', description: 'Channel lower bound price (for channel)' },
          high: { type: 'number', description: 'Channel upper bound price (for channel)' },
          orderflowSignal: {
            type: 'string',
            enum: [
              'ORDERFLOW_IMBALANCE',
              'ORDERFLOW_ABSORPTION',
              'ORDERFLOW_LIQ_CASCADE',
              'ORDERFLOW_BOOK_WALL',
              'ORDERFLOW_OI_SURGE',
              'ORDERFLOW_DELTA_DIVERGENCE',
              'ORDERFLOW_BIG_ORDER',
            ],
            description: 'Orderflow signal type (for kind="orderflow")',
          },
          side: { type: 'string', enum: ['BUY', 'SELL', 'LONG', 'SHORT', 'BULLISH', 'BEARISH', 'ANY'], description: 'Signal side filter' },
          shapeUid: { type: 'string', description: 'Drawing UID for kind="trendline"' },
          label: { type: 'string', description: 'Alert name / title' },
          message: { type: 'string', description: 'Alert notification note / reasoning' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_create_alert_draft', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        symbol: args?.symbol,
        exchange: args?.exchange,
        productType: args?.productType,
        kind: args?.kind,
        price: args?.price,
        op: args?.op,
        low: args?.low,
        high: args?.high,
        orderflowSignal: args?.orderflowSignal,
        side: args?.side,
        shapeUid: args?.shapeUid,
        label: args?.label,
        message: args?.message,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_manage_derived_overlay',
      description: 'Add, remove, or list Indicator-on-Indicator 2.0 derived overlays (sma, ema, wma, bb, donchian, stddev, rsi, zscore, roc, macd) on any mounted main or sub-pane indicator on the live ProChart grid.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          action: { type: 'string', enum: ['add', 'remove', 'list'], description: 'Operation: add, remove, or list derived overlays' },
          indicator: { type: 'string', description: 'Host indicator name (e.g. "rsi", "cvd", "oi", "vwap", "ema")' },
          indexType: { type: 'integer', description: 'Optional numeric host indicator indexType ID' },
          overlayType: {
            type: 'string',
            enum: SUPPORTED_DERIVED_OVERLAY_TYPES,
            description: 'Derived overlay type (for action="add")',
          },
          overlayId: { type: 'string', description: 'Derived overlay ID to remove (for action="remove"; omit to clear all overlays on that indicator)' },
          period: { type: 'integer', minimum: 1, maximum: 500, description: 'Lookback period for sma/ema/wma/bb/donchian/stddev/rsi/zscore/roc' },
          mult: { type: 'number', minimum: 0.1, maximum: 10, description: 'Band multiplier for bb or stddev' },
          fast: { type: 'integer', minimum: 2, maximum: 499, description: 'Fast EMA period for macd derived overlay' },
          slow: { type: 'integer', minimum: 3, maximum: 500, description: 'Slow EMA period for macd derived overlay' },
          signal: { type: 'integer', minimum: 2, maximum: 500, description: 'Signal EMA period for macd derived overlay' },
          color: { type: 'string', description: 'Optional hex color for overlay line' },
          lineWidth: { type: 'number', minimum: 1, maximum: 6, description: 'Line width (1-6)' },
          lineStyle: { type: 'string', enum: ['solid', 'dashed', 'dotted'], description: 'Line dash style' },
          id: { type: 'string', description: 'Optional custom overlay ID' },
          visible: { type: 'boolean', description: 'Initial visibility (default true)' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_manage_derived_overlay', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        action: args?.action,
        indicator: args?.indicator,
        indexType: args?.indexType,
        overlayType: args?.overlayType ?? args?.type,
        overlayId: args?.overlayId,
        period: args?.period ?? args?.length,
        mult: args?.mult,
        fast: args?.fast,
        slow: args?.slow,
        signal: args?.signal,
        color: args?.color,
        lineWidth: args?.lineWidth,
        lineStyle: args?.lineStyle,
        id: args?.id,
        visible: args?.visible,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_set_chart_style',
      description: 'Switch the active ProChart grid\'s chart style (candle, bars, hollow, heikin_ashi, line, area, baseline, range, renko, kagi, pnf, line_break, volume_bars, tick_bars, footprint, tpo) and/or Y-axis price scale mode (regular, log, percent, indexed100, invert).',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          style: {
            type: 'string',
            enum: SUPPORTED_CHART_STYLES,
            description: 'Main chart rendering style or orderflow mode',
          },
          priceScaleMode: {
            type: 'string',
            enum: SUPPORTED_PRICE_SCALE_MODES,
            description: 'Y-axis price scale mode (regular, log, percent, indexed100, invert)',
          },
          invert: { type: 'boolean', description: 'Explicitly enable or disable inverted Y-axis price scale' },
          nonTimeBarSize: { type: 'number', minimum: 0, description: 'Optional custom bar size for non-time styles (0 = auto ATR)' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_set_chart_style', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        style: args?.style ?? args?.chartStyle,
        priceScaleMode: args?.priceScaleMode ?? args?.scaleMode,
        invert: args?.invert,
        nonTimeBarSize: args?.nonTimeBarSize,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_open_script_screener',
      description: 'Open ProChart\'s Opportunity Screener Script Scan tab and load either a built-in CoinAnk Plaza strategy (by plazaId) or a custom Pine/JS script.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          plazaId: { type: 'string', description: 'Built-in Community Plaza strategy ID' },
          code: { type: 'string', description: 'Custom Pine Script or CoinAnk JS indicator code (if plazaId is omitted)' },
          language: { type: 'string', enum: ['auto', 'pine', 'js'], description: 'Source language when passing custom `code`', default: 'auto' },
          name: { type: 'string', description: 'Optional display title in the Script Scan tab' },
          interval: {
            type: 'string',
            enum: SCREENER_INTERVALS,
            description: 'Script scan timeframe (5m, 15m, 1h, 4h, 1d)',
          },
        },
      },
      handler: async (args) => {
        const plazaId = typeof args?.plazaId === 'string' ? args.plazaId.trim() : ''
        if (!plazaId && typeof args?.code === 'string' && args.code.trim()) {
          const script = readScriptMeta({ code: args.code, language: args?.language })
          const opened = await bridge.sendCommand('prochart_open_script_screener', {
            code: args.code,
            name: args?.name || script.annotation.name || 'MCP Screener Script',
            interval: args?.interval,
            language: script.detectedLanguage,
          }, { clientId: args?.clientId })
          return {
            ok: true,
            detectedLanguage: script.detectedLanguage,
            ...opened,
          }
        }
        return bridge.sendCommand('prochart_open_script_screener', {
          plazaId: args?.plazaId,
          code: args?.code,
          language: args?.language,
          name: args?.name,
          interval: args?.interval,
        }, { clientId: args?.clientId })
      },
    },
    {
      name: 'prochart_get_dom_signals',
      description: 'Read-only snapshot of the active ProChart grid\'s DOM Iceberg/Spoof overlay stats, Tape pattern overlay stats, Spot-Perp divergence overlay state, and mounted indicators/drawings count. Gracefully returns empty stats when overlays are disabled.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_get_dom_signals', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_open_options_suite',
      description: 'Open ProChart\'s right-hand Options Suite panel and focus a specific tab (gex, smile, term, surface, payoff, flow) with an optional strategy preset.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          tab: {
            type: 'string',
            enum: [...OPTIONS_SUITE_V2_TABS],
            description: 'Options Suite tab to focus (gex, smile, term, surface, payoff, flow)',
            default: 'gex',
          },
          preset: { type: 'string', description: 'Optional options strategy preset ID for the payoff tab (e.g. iron_condor, straddle, bull_call_spread)' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_open_options_suite', {
        tab: args?.tab,
        preset: args?.preset,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_open_hl_domino',
      description: 'Open ProChart\'s Liquidity Radar on the Hyperliquid Liquidation Domino Simulator tab, optionally setting a directional shock % (-20 to +20) and enabling the on-chart Hyperliquid Liquidation Map overlay (INDEX_HL_LIQ_MAP = 428).',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Optional target grid index when plotting INDEX_HL_LIQ_MAP' },
          gridId: { type: 'string', description: 'Optional target grid chartId when plotting INDEX_HL_LIQ_MAP' },
          shockPct: { type: 'number', minimum: -20, maximum: 20, description: 'Optional directional price shock % (-20 to +20)' },
          plotHlMap: { type: 'boolean', description: 'If true, also enable the Hyperliquid Liquidation Map overlay (428) on the active chart', default: false },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_open_hl_domino', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        shockPct: args?.shockPct,
        plotHlMap: Boolean(args?.plotHlMap),
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_set_grid_layout',
      description: 'Switch the live ProChart workspace multi-chart grid layout count (1-9, 12, or 16 grids).',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['gridSize'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridSize: {
            type: 'integer',
            enum: SUPPORTED_GRID_SIZES,
            minimum: 1,
            maximum: 16,
            description: 'Target multi-chart grid count (1-9, 12, or 16)',
          },
          layoutIndex: { type: 'integer', minimum: 0, maximum: 8, description: 'Optional layout arrangement preset index' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_set_grid_layout', {
        gridSize: args?.gridSize,
        layoutIndex: args?.layoutIndex,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_open_community_plaza',
      description: 'Open ProChart\'s Community Plaza modal to browse indicator scripts, workspace presets, or trading ideas, with optional category and search query prefill.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          category: { type: 'string', description: 'Optional Plaza category tag (e.g. derivatives, orderflow, options, breakout, trend)' },
          query: { type: 'string', description: 'Optional search query to filter Plaza items' },
          tab: { type: 'string', enum: ['presets', 'scripts', 'ideas'], description: 'Optional Plaza modal tab' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_open_community_plaza', {
        category: args?.category,
        query: args?.query,
        tab: args?.tab,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_get_data_window',
      description: 'Read-only, Bar Replay-safe snapshot of the active ProChart grid\'s OHLCV candle values and all active main/sub-pane indicator readouts at the latest visible bar (or `barOffset` bars back). Never leaks future bars during Bar Replay.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          barOffset: {
            type: 'integer',
            minimum: 0,
            maximum: 500,
            description: 'Bars back from latest visible/replay-cutoff bar (0 = latest bar, 1 = previous bar)',
            default: 0,
          },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_get_data_window', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        barOffset: args?.barOffset,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_open_funding_matrix',
      description: 'Open ProChart\'s Liquidity Radar panel directly on the Funding & Coinbase Premium (Funding & CB) arbitrage matrix view, optionally focusing a specific coin.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          coin: { type: 'string', description: 'Optional base coin to focus in the Funding & CB matrix (e.g. BTC, ETH, SOL)' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_open_funding_matrix', {
        coin: args?.coin,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_set_orderflow_layers',
      description: 'Batch-configure OrderFlow visualization layers on a live ProChart grid: chartStyle (candle, range, renko, volume_bars, tick_bars, footprint, tpo), Footprint, on-demand X-Ray Magnifier, L2HM1 Heatmap Runs, L2HM1 Volume Bubbles, Order Walls (Replay-safe: auto-skipped during Bar Replay), Bar Statistics, TPO, and optional AGG multi-exchange symbol navigation.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          chartStyle: { type: 'string', enum: SUPPORTED_CHART_STYLES, description: 'Optional chart style (e.g. candle, range, renko, volume_bars, tick_bars, footprint, tpo)' },
          nonTimeBarSize: { type: 'number', minimum: 0, description: 'Optional non-time bar size threshold (0 = auto)' },
          footprint: { type: 'boolean', description: 'Enable or disable Footprint overlay' },
          xrayMagnifier: { type: 'boolean', description: 'Enable or disable on-demand X-Ray Footprint Magnifier' },
          l2HeatmapRuns: {
            type: 'object',
            description: 'L2HM1 Historical Heatmap Runs layer config',
            properties: {
              enabled: { type: 'boolean' },
              range: { type: 'string', enum: ['auto', '24h', '7d'] },
              opacity: { type: 'number', minimum: 0.1, maximum: 1 },
              palette: { type: 'string', enum: ['thermal', 'viridis', 'ice', 'amber'] },
            },
          },
          l2HeatmapBubbles: {
            type: 'object',
            description: 'L2HM1 Heatmap Volume Bubbles layer config',
            properties: {
              enabled: { type: 'boolean' },
              mode: { type: 'string', enum: ['split', 'net'] },
              sensitivity: { type: 'string', enum: ['p80', 'p90', 'p95', 'p99'] },
              scale: { type: 'number', minimum: 0.5, maximum: 2.0 },
              opacity: { type: 'number', minimum: 0.25, maximum: 0.95 },
            },
          },
          orderWalls: { type: 'boolean', description: 'Enable or disable live resting Order Walls (skipped safely in Bar Replay)' },
          barStatistics: { type: 'boolean', description: 'Enable or disable Bar Statistics sub-pane' },
          tpo: { type: 'boolean', description: 'Enable or disable TPO Market Profile overlay' },
          aggSymbol: { type: 'string', description: 'Optional AGG multi-exchange symbol (e.g. AGG:BTCUSDT@BINANCE+OKX or AGG:ETHUSDT:SPOT@BINANCE+COINBASE)' },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_set_orderflow_layers', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        chartStyle: args?.chartStyle,
        nonTimeBarSize: args?.nonTimeBarSize,
        footprint: args?.footprint,
        xrayMagnifier: args?.xrayMagnifier,
        l2HeatmapRuns: args?.l2HeatmapRuns,
        l2HeatmapBubbles: args?.l2HeatmapBubbles,
        orderWalls: args?.orderWalls,
        barStatistics: args?.barStatistics,
        tpo: args?.tpo,
        aggSymbol: args?.aggSymbol,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_get_order_walls',
      description: 'Read active resting bid/ask Order Walls on a live ProChart grid sorted by USD notional descending (price, usd, distPct, side, age/persistence). Strictly Replay zero-leak: returns empty walls with replayBlocked=true during Bar Replay.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          side: { type: 'string', enum: ['all', 'bid', 'ask'], description: 'Filter walls by side (all, bid, ask)', default: 'all' },
          limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Maximum walls to return (1-50)', default: 10 },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_get_order_walls', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        side: args?.side,
        limit: args?.limit,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_control_replay',
      description: 'Inspect or control Bar Replay on a live ProChart grid: status, start (optional startTs & speed), play, pause, step (forward/backward steps), set_speed (0.25-10x), or exit.',
      annotations: { readOnlyHint: false, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          action: {
            type: 'string',
            enum: ['status', 'start', 'play', 'pause', 'step', 'set_speed', 'exit'],
            description: 'Replay control action',
          },
          startTs: { type: 'number', description: 'Optional start timestamp in epoch ms for action="start"' },
          speed: { type: 'number', minimum: 0.25, maximum: 10, description: 'Playback speed multiplier (0.25 to 10) for set_speed/start' },
          steps: { type: 'integer', minimum: -50, maximum: 50, description: 'Bars to step (positive=forward, negative=backward) for action="step"', default: 1 },
        },
      },
      handler: (args) => bridge.sendCommand('prochart_control_replay', {
        gridIndex: args?.gridIndex,
        gridId: args?.gridId,
        action: args?.action,
        startTs: args?.startTs,
        speed: args?.speed,
        steps: args?.steps,
      }, { clientId: args?.clientId }),
    },
    {
      name: 'prochart_capture_chart_snapshot',
      description: 'Capture a downscaled, compressed JPEG or WebP snapshot of the active ProChart canvas (maxWidth <= 1280, adaptive quality bounded <= 260KB base64). Returns structured snapshot metadata plus an MCP image content block for multimodal vision inspection.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          clientId: { type: 'string', description: 'Optional target ProChart tab clientId' },
          gridIndex: { type: 'integer', minimum: 0, maximum: 15, description: 'Zero-based target grid index (0-15)' },
          gridId: { type: 'string', description: 'Optional target grid chartId' },
          format: { type: 'string', enum: ['jpeg', 'webp'], description: 'Image encoding format (jpeg or webp)', default: 'jpeg' },
          maxWidth: { type: 'integer', minimum: 320, maximum: 1280, description: 'Maximum output width in pixels (320-1280)', default: 1280 },
          quality: { type: 'number', minimum: 0.2, maximum: 0.95, description: 'Initial compression quality (0.2-0.95)', default: 0.8 },
        },
      },
      handler: async (args) => {
        const res = await bridge.sendCommand('prochart_capture_chart_snapshot', {
          gridIndex: args?.gridIndex,
          gridId: args?.gridId,
          format: args?.format,
          maxWidth: args?.maxWidth,
          quality: args?.quality,
        }, { clientId: args?.clientId })

        if (!res || res.ok === false || typeof res.base64 !== 'string' || !res.base64) {
          return res || { ok: false, code: 'SNAPSHOT_UNAVAILABLE', error: 'Chart snapshot unavailable' }
        }

        const mimeType = res.mimeType || 'image/jpeg'
        const payload = {
          ok: true,
          mimeType,
          width: res.width,
          height: res.height,
          byteLength: res.byteLength,
          symbol: res.symbol || '',
          interval: res.interval || '',
          replayActive: Boolean(res.replayActive),
          base64: res.base64,
          dataUrl: res.dataUrl || `data:${mimeType};base64,${res.base64}`,
        }
        const metaText = JSON.stringify({
          ok: payload.ok,
          mimeType: payload.mimeType,
          width: payload.width,
          height: payload.height,
          byteLength: payload.byteLength,
          symbol: payload.symbol,
          interval: payload.interval,
          replayActive: payload.replayActive,
        }, null, 2)

        return {
          ...payload,
          content: [
            { type: 'image', data: payload.base64, mimeType: payload.mimeType },
            { type: 'text', text: metaText },
          ],
          isError: false,
        }
      },
    },
  ]
}
