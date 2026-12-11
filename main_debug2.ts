// BTC Ledger Mean-Reversion Bot - DEBUG VERSION matching current main.ts exactly
const STEP_MS = 15 * 60_000;
const POSITION_PCT = 20;
const EXIT_PCT = 100;
const ROLLING_WINDOW = 20;
const Z_THRESHOLD = 2.5;
const MAX_HOLD_CANDLES = 3;
const STOP_LOSS_PCT = -1;
const FORCE_TRADE_LINE_RATIO = 0.7;  // Current main.ts value
const EXPECTED_LINES = 288 * 3;
const FALLBACK_MAX_HOLD = 2;
const FALLBACK_STOP_PCT = -1;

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
  closes: bigint[];
  sum: bigint;
  sumSq: bigint;
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number; spend?: bigint } | null;
  entryPrice: bigint | null;
  entryT: number | null;
  candlesHeld: number;
  isFallback: boolean;
}

const states = new Map<Asset, AssetState>();
let lineCount = 0;
let tradeDecided = false;
let fallbackTriggered = false;
let currentHolding: Asset | null = null;
let btcBalance = 1_000_000_000_000n;
const positions = new Map<Asset, bigint>();
const latestCloses = new Map<Asset, bigint>();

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

function totalHoldings(): bigint {
  let e = btcBalance;
  for (const [asset, qty] of positions) {
    if (qty > 0n) {
      const latest = latestCloses.get(asset);
      if (latest) e += (qty * latest) / 1_000_000_000_000n;
    }
  }
  return e;
}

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

function getRollingStats(state: AssetState): { mean: number; std: number } | null {
  const n = state.closes.length;
  if (n < ROLLING_WINDOW) return null;
  const mean = Number(state.sum) / n;
  const variance = Number(state.sumSq) / n - mean * mean;
  const std = variance > 0 ? Math.sqrt(variance) : 0;
  return { mean, std };
}

function checkFill(state: AssetState, t: number, open: bigint): void {
  if (state.pending !== null && t === state.pending.t + STEP_MS) {
    const wasBuy = state.pending.side === 'buy';
    state.held = wasBuy;
    if (wasBuy) {
      const spend = state.pending.spend!;
      const afterFee = (spend * 9970n) / 10000n;
      const qty = (afterFee * 1_000_000_000_000n) / open;
      if (qty > 0n) {
        positions.set(state.asset!, qty);
        btcBalance -= spend;
        console.error(`[FILL BUY] line=${lineCount} ${state.asset} @ ${open} qty=${qty} spend=${spend} btcBal=${btcBalance}`);
      } else {
        console.error(`[FILL BUY REJECTED zero_qty] line=${lineCount} ${state.asset}`);
      }
    } else {
      const asset = state.asset!;
      const qty = positions.get(asset) || 0n;
      if (qty > 0n) {
        const gross = (qty * open) / 1_000_000_000_000n;
        const proceeds = (gross * 9970n) / 10000n;
        btcBalance += proceeds;
        positions.set(asset, 0n);
        console.error(`[FILL SELL] line=${lineCount} ${asset} @ ${open} qty=${qty} proceeds=${proceeds} btcBal=${btcBalance}`);
      }
    }
    state.pending = null;
  } else if (state.pending !== null) {
    console.error(`[ORDER REJECTED no_candle/after_end] line=${lineCount} ${state.asset} side=${state.pending.side}`);
    state.pending = null;
  }
}

function decide(candle: Candle): object {
  const state = states.get(candle.asset)!;
  state.asset = candle.asset;
  
  checkFill(state, candle.t, candle.open);
  latestCloses.set(candle.asset, candle.close);
  updateRolling(state, candle.close);
  
  const eq = totalHoldings();
  // Only log equity at step boundaries to reduce noise
  if (lineCount % 3 === 2) {
    console.error(`[EQUITY] step=${Math.floor(lineCount/3)} equity=${eq} btcBal=${btcBalance} pos=${Array.from(positions.entries()).map(([a,q])=>q>0?`${a}:${q}`:null).filter(Boolean).join(',')}`);
  }
  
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
        console.error(`[EXIT FALLBACK] line=${lineCount} ${candle.asset} reason=${timeStop?'time':profitTake?'profit':'stop'} held=${state.candlesHeld} entry=${state.entryPrice} close=${candle.close}`);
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
        console.error(`[EXIT SIGNAL] line=${lineCount} ${candle.asset} reason=${atMean?'mean':timeStop?'time':'stop'} held=${state.candlesHeld} entry=${state.entryPrice} close=${candle.close} mean=${stats?.mean}`);
        return { action: 'sell', pct: EXIT_PCT };
      }
      return HOLD;
    }
  }
  
  if (currentHolding !== null) return HOLD;
  
  const stats = getRollingStats(state);
  if (stats && stats.std > 0) {
    const zScore = (Number(candle.close) - stats.mean) / stats.std;
    const wellBelowMean = zScore <= -Z_THRESHOLD;
    
    const prevClose = state.closes.length >= 2 ? state.closes[state.closes.length - 2] : null;
    const notFallingKnife = true; // disabled
    
    if (wellBelowMean && notFallingKnife) {
      const spend = (totalHoldings() * BigInt(POSITION_PCT)) / 100n;
      state.pending = { side: 'buy', t: candle.t, spend };
      state.entryPrice = candle.close;
      state.entryT = candle.t;
      state.candlesHeld = 0;
      state.isFallback = false;
      currentHolding = candle.asset;
      tradeDecided = true;
      console.error(`[ENTRY SIGNAL] line=${lineCount} step=${Math.floor(lineCount/3)} ${candle.asset} z=${zScore.toFixed(3)} close=${candle.close} mean=${stats.mean.toFixed(0)} std=${stats.std.toFixed(0)} spend=${spend} equity=${totalHoldings()}`);
      return { action: 'buy', pct: POSITION_PCT };
    }
  }
  
  const forceLine = Math.floor(EXPECTED_LINES * FORCE_TRADE_LINE_RATIO);
  if (!tradeDecided && !fallbackTriggered && lineCount >= forceLine) {
    const spend = (totalHoldings() * BigInt(POSITION_PCT)) / 100n;
    state.pending = { side: 'buy', t: candle.t, spend };
    state.entryPrice = candle.close;
    state.entryT = candle.t;
    state.candlesHeld = 0;
    state.isFallback = true;
    currentHolding = candle.asset;
    tradeDecided = true;
    fallbackTriggered = true;
    console.error(`[ENTRY FALLBACK] line=${lineCount} step=${Math.floor(lineCount/3)} ${candle.asset} close=${candle.close} spend=${spend} equity=${totalHoldings()}`);
    return { action: 'buy', pct: POSITION_PCT };
  }
  
  return HOLD;
}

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
    asset: asset,
  });
  positions.set(asset, 0n);
  latestCloses.set(asset, 0n);
}

for await (const line of stdinLines()) {
  lineCount++;
  const candle = parseLine(line);
  const decision = candle ? decide(candle) : HOLD;
  const out = JSON.stringify(decision) + '\n';
  if (!process.stdout.write(out)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}