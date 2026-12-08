// BTC Ledger Mean-Reversion Bot
// Strategy: Stay in cash nearly all the time. Enter only on strong mean-reversion signals.
// One asset at a time, 20% position. Exit at mean recovery, 3-candle time stop, or -1.0% stop.
// GUARANTEED BAR: hard fallback at 60% of window lines (518) forces one 20% trade if none decided yet.

const STEP_MS = 15 * 60_000;
const POSITION_PCT = 20;            // exactly 20% minimum
const EXIT_PCT = 100;               // sell 100% on exit
const ROLLING_WINDOW = 20;          // 16-24 candles, using 20
const Z_THRESHOLD = 2.5;            // z-score threshold for entry
const MAX_HOLD_CANDLES = 3;         // time stop: max 3 candles held (signal path)
const STOP_LOSS_PCT = -1.0;         // stop loss at -1.0% from entry
const FORCE_TRADE_LINE_RATIO = 0.6; // force trade at 60% of expected lines
const EXPECTED_LINES = 288 * 3;     // 864 max lines in window
const FALLBACK_MAX_HOLD = 2;        // fallback holds max 2 candles
const FALLBACK_STOP_PCT = -1.0;     // fallback stop at -1.0%

const HOLD = { action: 'hold' } as const;
const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
type Asset = typeof ASSETS[number];

interface Candle {
  asset: Asset;
  t: number;
  open: bigint;
  high: bigint;
  low: bigint;
  close: bigint;
}

interface AssetState {
  closes: bigint[];              // rolling window of closes
  sum: bigint;                   // sum of closes in window
  sumSq: bigint;                 // sum of squares for variance
  held: boolean;                 // currently holding this asset
  pending: { side: 'buy' | 'sell'; t: number } | null;
  entryPrice: bigint | null;     // entry close price (where we bought)
  entryT: number | null;         // timestamp of entry candle
  candlesHeld: number;           // number of candles held since entry
  isFallback: boolean;           // true if this position came from fallback
}

const states = new Map<Asset, AssetState>();
let lineCount = 0;
let tradeDecided = false;         // true once ANY buy/sell decided (signal or fallback)
let fallbackTriggered = false;    // true once fallback has fired
let currentHolding: Asset | null = null;

/** Parse a candle line from stdin. Returns null if invalid. */
function parseLine(line: string): Candle | null {
  try {
    const c = JSON.parse(line);
    if (!c || typeof c !== 'object') return null;
    const { asset, t, open, high, low, close, volume } = c;
    if (typeof asset !== 'string' || !ASSETS.includes(asset as Asset)) return null;
    if (!Number.isSafeInteger(t)) return null;
    if (typeof open !== 'string' || typeof high !== 'string' || typeof low !== 'string' || typeof close !== 'string' || typeof volume !== 'string') return null;
    if (!/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(high) || !/^[1-9][0-9]{0,19}$/.test(low) || !/^[0-9]{1,20}$/.test(close)) return null;
    return { asset: asset as Asset, t, open: BigInt(open), high: BigInt(high), low: BigInt(low), close: BigInt(close) };
  } catch {
    return null;
  }
}

/** Update rolling stats with a new close price. */
function updateRolling(state: AssetState, close: bigint): void {
  state.closes.push(close);
  state.sum += close;
  state.sumSq += close * close;
  if (state.closes.length > ROLLING_WINDOW) {
    const old = state.closes.shift()!;
    state.sum -= old;
    state.sumSq -= old * old;
  }
}

/** Get rolling mean and std dev. Returns null if not enough samples. */
function getRollingStats(state: AssetState): { mean: number; std: number } | null {
  const n = state.closes.length;
  if (n < ROLLING_WINDOW) return null;
  const mean = Number(state.sum) / n;
  const variance = Number(state.sumSq) / n - mean * mean;
  const std = variance > 0 ? Math.sqrt(variance) : 0;
  return { mean, std };
}

/** Check if a pending order from previous step filled at this candle's open. */
function checkFill(state: AssetState, t: number): void {
  if (state.pending !== null && t === state.pending.t + STEP_MS) {
    state.held = state.pending.side === 'buy';
    state.pending = null;
  } else if (state.pending !== null) {
    // Order rejected (no candle at next step or last step)
    state.pending = null;
  }
}

/** Decide action for one candle. */
function decide(candle: Candle): object {
  const state = states.get(candle.asset)!;
  
  // Check if previous order filled
  checkFill(state, candle.t);
  
  // Update rolling stats with this candle's close
  updateRolling(state, candle.close);
  
  // If we hold this asset, check exit conditions
  if (state.held) {
    state.candlesHeld++;
    
    if (state.isFallback) {
      // Fallback exit logic: max 2 candles, profit-take at any gain, stop at -1.0%
      const timeStop = state.candlesHeld >= FALLBACK_MAX_HOLD;
      const profitTake = state.entryPrice && candle.close > state.entryPrice;
      const stopLoss = state.entryPrice && candle.close * 10000n < state.entryPrice * (10000n + BigInt(Math.round(FALLBACK_STOP_PCT * 100)));
      
      if (timeStop || profitTake || stopLoss) {
        state.pending = { side: 'sell', t: candle.t };
        state.held = false;
        state.entryPrice = null;
        state.entryT = null;
        state.candlesHeld = 0;
        state.isFallback = false;
        currentHolding = null;
        return { action: 'sell', pct: EXIT_PCT };
      }
      return HOLD;
    } else {
      // Signal path exit logic: mean recovery, 3-candle time stop, -1.0% stop
      const stats = getRollingStats(state);
      const atMean = stats && candle.close >= BigInt(Math.round(stats.mean));
      const timeStop = state.candlesHeld >= MAX_HOLD_CANDLES;
      const stopLoss = state.entryPrice && candle.close * 10000n < state.entryPrice * (10000n + BigInt(Math.round(STOP_LOSS_PCT * 100)));
      
      if (atMean || timeStop || stopLoss) {
        state.pending = { side: 'sell', t: candle.t };
        state.held = false;
        state.entryPrice = null;
        state.entryT = null;
        state.candlesHeld = 0;
        currentHolding = null;
        return { action: 'sell', pct: EXIT_PCT };
      }
      return HOLD;
    }
  }
  
  // Not holding this asset. Can we enter?
  // Only one position at a time
  if (currentHolding !== null) return HOLD;
  
  // SIGNAL PATH: try mean-reversion entry
  const stats = getRollingStats(state);
  if (stats && stats.std > 0) {
    const zScore = (Number(candle.close) - stats.mean) / stats.std;
    const wellBelowMean = zScore <= -Z_THRESHOLD;
    
    // Entry filter: not a falling knife - current close >= previous close
    const prevClose = state.closes.length >= 2 ? state.closes[state.closes.length - 2] : null;
    const notFallingKnife = prevClose !== null && candle.close >= prevClose;
    
    if (wellBelowMean && notFallingKnife) {
      state.pending = { side: 'buy', t: candle.t };
      state.entryPrice = candle.close;
      state.entryT = candle.t;
      state.candlesHeld = 0;
      state.isFallback = false;
      currentHolding = candle.asset;
      tradeDecided = true;
      return { action: 'buy', pct: POSITION_PCT };
    }
  }
  
  // FALLBACK PATH: hard guarantee at line budget
  // Fires ONCE when lineCount reaches threshold and no trade has been decided yet
  const forceLine = Math.floor(EXPECTED_LINES * FORCE_TRADE_LINE_RATIO); // 518
  if (!tradeDecided && !fallbackTriggered && lineCount >= forceLine) {
    // Buy 20% on this asset, no conditions
    state.pending = { side: 'buy', t: candle.t };
    state.entryPrice = candle.close;
    state.entryT = candle.t;
    state.candlesHeld = 0;
    state.isFallback = true;
    currentHolding = candle.asset;
    tradeDecided = true;
    fallbackTriggered = true;
    return { action: 'buy', pct: POSITION_PCT };
  }
  
  return HOLD;
}

/** Read stdin line by line (split on \n only). */
async function* stdinLines(): AsyncGenerator<string> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    let nl: number;
    while ((nl = rest.indexOf(0x0a)) !== -1) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

// Initialize states for all assets
for (const asset of ASSETS) {
  states.set(asset, {
    closes: [],
    sum: 0n,
    sumSq: 0n,
    held: false,
    pending: null,
    entryPrice: null,
    entryT: null,
    candlesHeld: 0,
    isFallback: false,
  });
}

// Main loop
for await (const line of stdinLines()) {
  lineCount++;
  const candle = parseLine(line);
  const decision = candle ? decide(candle) : HOLD;
  const out = JSON.stringify(decision) + '\n';
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}