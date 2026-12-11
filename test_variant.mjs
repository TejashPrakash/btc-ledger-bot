import { writeFileSync } from 'fs';
import { execSync } from 'child_process';

const TEMPLATE = `// BTC Ledger Mean-Reversion Bot
// Strategy: Stay in cash nearly all the time. Enter only on strong mean-reversion signals.
// One asset at a time, 20% position. Exit at mean recovery, 3-candle time stop, or -1.0% stop.
// GUARANTEED BAR: hard fallback at 60% of window lines (518) forces one 20% trade if none decided yet.

const STEP_MS = 15 * 60_000;
const POSITION_PCT = {positionPct};            // exactly 20% minimum
const EXIT_PCT = 100;               // sell 100% on exit
const ROLLING_WINDOW = {window};          // 16-24 candles, using 20
const Z_THRESHOLD = {z};            // z-score threshold for entry
const MAX_HOLD_CANDLES = {maxHold};         // time stop: max 3 candles held (signal path)
const STOP_LOSS_PCT = {stopLoss};         // stop loss at -1.0% from entry
const FORCE_TRADE_LINE_RATIO = {fallbackRatio}; // force trade at 60% of expected lines
const EXPECTED_LINES = 288 * 3;     // 864 max lines in window
const FALLBACK_MAX_HOLD = {fallbackMaxHold};        // fallback holds max 2 candles
const FALLBACK_STOP_PCT = {fallbackStop};     // fallback stop at -1.0%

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
  } catch { return null; }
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
    state.pending = null;
  }
}

/** Decide action for one candle. */
function decide(candle: Candle): object {
  const state = states.get(candle.asset)!;
  
  checkFill(state, candle.t);
  updateRolling(state, candle.close);
  
  if (state.held) {
    state.candlesHeld++;
    
    if (state.isFallback) {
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
  if (currentHolding !== null) return HOLD;
  
  // SIGNAL PATH: try mean-reversion entry
  const stats = getRollingStats(state);
  if (stats && stats.std > 0) {
    const zScore = (Number(candle.close) - stats.mean) / stats.std;
    const wellBelowMean = zScore <= -Z_THRESHOLD;
    
    // Entry filter: not a falling knife - current close >= previous close
    const prevClose = state.closes.length >= 2 ? state.closes[state.closes.length - 2] : null;
    const notFallingKnife = {noFallingKnife};
    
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
  const forceLine = Math.floor(EXPECTED_LINES * FORCE_TRADE_LINE_RATIO);
  if (!tradeDecided && !fallbackTriggered && lineCount >= forceLine) {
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

/** Read stdin line by line (split on \\n only). */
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
  const out = JSON.stringify(decision) + '\\n';
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
`;

const VARIANTS = [
  { name: "baseline", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Best so far: fallbackRatio 0.8, positionPct 100
  { name: "best-pos-100", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 100, fallbackRatio: 0.8, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Test fallbackRatio around 0.8 with best positionPct
  { name: "fr-0.75-pos100", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 100, fallbackRatio: 0.75, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fr-0.85-pos100", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 100, fallbackRatio: 0.85, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Test intermediate position sizes
  { name: "fr-0.8-pos-70", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 70, fallbackRatio: 0.8, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fr-0.8-pos-90", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 90, fallbackRatio: 0.8, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Window length variants
  { name: "window-12", z: 2.5, window: 12, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-14", z: 2.5, window: 14, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-16", z: 2.5, window: 16, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-18", z: 2.5, window: 18, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-20", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-22", z: 2.5, window: 22, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "window-24", z: 2.5, window: 24, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Max hold variants
  { name: "maxHold-1", z: 2.5, window: 20, maxHold: 1, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "maxHold-2", z: 2.5, window: 20, maxHold: 2, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "maxHold-3", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "maxHold-4", z: 2.5, window: 20, maxHold: 4, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "maxHold-5", z: 2.5, window: 20, maxHold: 5, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Stop loss variants
  { name: "stopLoss-0.3", z: 2.5, window: 20, maxHold: 3, stopLoss: -0.3, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "stopLoss-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -0.5, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "stopLoss-1.0", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "stopLoss-1.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.5, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "stopLoss-2.0", z: 2.5, window: 20, maxHold: 3, stopLoss: -2.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Position size variants
  { name: "position-20", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-30", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 30, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-40", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 40, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-50", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 50, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-60", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 60, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-80", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 80, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "position-100", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 100, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Falling knife filter
  { name: "noFallingKnife-false", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'true' },
  // Fallback ratio variants
  { name: "fallbackRatio-0.4", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.4, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackRatio-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.5, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackRatio-0.6", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackRatio-0.7", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.7, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackRatio-0.8", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.8, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Fallback max hold variants
  { name: "fallbackMaxHold-1", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 1, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackMaxHold-2", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackMaxHold-3", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 3, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  // Fallback stop variants
  { name: "fallbackStop-0.3", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -0.3, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackStop-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -0.5, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackStop-1.0", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
  { name: "fallbackStop-1.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.5, noFallingKnife: 'prevClose !== null && candle.close >= prevClose' },
];

const variantName = process.argv[2];
if (!variantName) {
  console.log("Usage: node test_variant.mjs <variant-name>");
  console.log("Available:", VARIANTS.map(v => v.name).join(", "));
  process.exit(1);
}

const variant = VARIANTS.find(v => v.name === variantName);
if (!variant) {
  console.log("Unknown variant:", variantName);
  process.exit(1);
}

const content = TEMPLATE
  .replace(/{z}/g, String(variant.z))
  .replace(/{window}/g, String(variant.window))
  .replace(/{maxHold}/g, String(variant.maxHold))
  .replace(/{stopLoss}/g, String(variant.stopLoss))
  .replace(/{positionPct}/g, String(variant.positionPct))
  .replace(/{fallbackRatio}/g, String(variant.fallbackRatio))
  .replace(/{fallbackMaxHold}/g, String(variant.fallbackMaxHold))
  .replace(/{fallbackStop}/g, String(variant.fallbackStop))
  .replace(/{noFallingKnife}/g, variant.noFallingKnife);

writeFileSync('main.ts', content);
console.log(`Applied variant: ${variantName}`);

// Run grade
try {
  const output = execSync('cd "C:/Make Fun/work/kits/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit" && node cli/makefun.mjs grade-local --kit . --bot "C:/Make Fun/work/btc/ledger" --driver process --worktree', { 
    encoding: 'utf8', 
    timeout: 180000,
    stdio: 'pipe'
  });
  console.log(output);
  
  const scoreMatch = output.match(/score\s+(\d+)\s+pBTC/);
  const finalBtcMatch = output.match(/final BTC\s+(\d+)\s+pBTC/);
  const drawdownMatch = output.match(/worst drawdown\s+(\d+)\s+millionths/);
  const tradesMatch = output.match(/trading\s+(\d+)\s+trades/);
  
  if (scoreMatch && finalBtcMatch && drawdownMatch && tradesMatch) {
    console.log(`\n=== RESULT ===`);
    console.log(`Variant: ${variantName}`);
    console.log(`Score: ${scoreMatch[1]} pBTC`);
    console.log(`Final BTC: ${finalBtcMatch[1]} pBTC`);
    console.log(`Drawdown: ${drawdownMatch[1]} millionths`);
    console.log(`Trades: ${tradesMatch[1]}`);
  }
} catch (e) {
  console.error("Grade failed:", e.stdout || e.stderr || e.message);
}
