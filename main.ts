const ASSETS: string[] = ["ETH", "SOL", "RAY"];

// The trailing stop is measured from the highest close since entry.
const TRAILING_STOP = 0.95;

// One early probe trade keeps the entry prize-eligible whatever the market does.
const PROBE_MIN_STEP = 6;
const PROBE_MOMENTUM_BARS = 12;
const PROBE_PCT = 20;
const PROBE_MAX_HOLD_STEPS = 8;

const LONG_MOMENTUM_BARS = 96;
const LONG_MOMENTUM_THRESHOLD = 0.03;
const SWITCH_MARGIN = 0.02;
const FEE_MULTIPLIER = 0.997;
const MAX_BUY_PCT = 99;
const MIN_TRADE_PCT = 20;

const closesByAsset: Record<string, number[]> = {};
const peakByAsset: Record<string, number> = {};

let cash = 1;
let positionAsset: string | null = null;
let positionSize = 0;
let trades = 0;
let step = -1;
let lastT: number | null = null;
let entryStep = 0;

function momentum(asset: string, n: number): number | null {
  const closes = closesByAsset[asset];
  if (!closes || closes.length < n + 1) return null;
  const last = closes[closes.length - 1];
  const back = closes[closes.length - 1 - n];
  if (!back) return null;
  return last / back - 1;
}

function totalHoldings(): number {
  let total = cash;
  if (positionAsset !== null && positionSize > 0) {
    const closes = closesByAsset[positionAsset];
    if (closes && closes.length > 0) {
      total += positionSize * closes[closes.length - 1];
    }
  }
  return total;
}

function emit(value: Record<string, string | number>): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}

function emitHold(): void {
  emit({ action: "hold" });
}

function doBuy(asset: string, pct: number, close: number): void {
  trades++;
  entryStep = step;
  const spend = (totalHoldings() * pct) / 100;
  cash -= spend;
  if (cash < 0) cash = 0;
  positionSize = close > 0 ? (spend * FEE_MULTIPLIER) / close : 0;
  positionAsset = asset;
  peakByAsset[asset] = close;
}

function doSellAll(close: number): void {
  trades++;
  cash += positionSize * close * FEE_MULTIPLIER;
  positionSize = 0;
  positionAsset = null;
}

function handleLine(line: string): void {
  let candle: any;
  try {
    candle = JSON.parse(line);
  } catch {
    emitHold();
    return;
  }

  const asset = candle?.asset;
  const t = candle?.t;
  const close = Number(candle?.close);

  if (
    typeof asset !== "string" ||
    asset.length === 0 ||
    typeof t !== "number" ||
    !Number.isFinite(t) ||
    !Number.isFinite(close) ||
    close <= 0
  ) {
    emitHold();
    return;
  }

  if (t !== lastT) {
    step++;
    lastT = t;
  }

  let closes = closesByAsset[asset];
  if (!closes) {
    closes = [];
    closesByAsset[asset] = closes;
  }
  closes.push(close);
  if (closes.length > 200) {
    closes.splice(0, closes.length - 200);
  }

  if (positionAsset !== null) {
    if (asset !== positionAsset) {
      emitHold();
      return;
    }

    const previousPeak = peakByAsset[asset];
    const peak =
      previousPeak === undefined ? close : Math.max(previousPeak, close);
    peakByAsset[asset] = peak;

    let shouldSell = false;
    if (close < peak * TRAILING_STOP) shouldSell = true;
    if (trades === 1 && step - entryStep >= PROBE_MAX_HOLD_STEPS) {
      shouldSell = true;
    }

    const myMomentum = momentum(asset, LONG_MOMENTUM_BARS);
    if (myMomentum !== null) {
      for (const other of ASSETS) {
        if (other === asset) continue;
        const otherMomentum = momentum(other, LONG_MOMENTUM_BARS);
        if (
          otherMomentum !== null &&
          otherMomentum > myMomentum + SWITCH_MARGIN &&
          otherMomentum > LONG_MOMENTUM_THRESHOLD
        ) {
          shouldSell = true;
          break;
        }
      }
    }

    if (shouldSell) {
      doSellAll(close);
      emit({ action: "sell", pct: 100 });
      return;
    }

    emitHold();
    return;
  }

  if (trades === 0) {
    if (step >= PROBE_MIN_STEP) {
      const probeMomentum = momentum(asset, PROBE_MOMENTUM_BARS);
      if (probeMomentum !== null && probeMomentum > 0) {
        doBuy(asset, PROBE_PCT, close);
        emit({ action: "buy", pct: PROBE_PCT });
        return;
      }
    }
    emitHold();
    return;
  }

  const longMomentum = momentum(asset, LONG_MOMENTUM_BARS);
  if (longMomentum !== null && longMomentum > LONG_MOMENTUM_THRESHOLD) {
    let isTop = true;
    for (const other of ASSETS) {
      if (other === asset) continue;
      const otherMomentum = momentum(other, LONG_MOMENTUM_BARS);
      if (otherMomentum !== null && otherMomentum >= longMomentum) {
        isTop = false;
        break;
      }
    }

    if (isTop) {
      const total = totalHoldings();
      let pct = total > 0 ? Math.floor((cash / total) * 100) : MAX_BUY_PCT;
      pct = Math.max(MIN_TRADE_PCT, Math.min(MAX_BUY_PCT, pct));
      doBuy(asset, pct, close);
      emit({ action: "buy", pct });
      return;
    }
  }

  emitHold();
}

process.stdin.setEncoding("utf8");
let buffer = "";

process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let newlineIndex = buffer.indexOf("\n");
  while (newlineIndex >= 0) {
    const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
    buffer = buffer.slice(newlineIndex + 1);
    handleLine(line);
    newlineIndex = buffer.indexOf("\n");
  }
});

process.stdin.on("end", () => {
  if (buffer.length > 0) {
    const line = buffer.replace(/\r$/, "");
    buffer = "";
    handleLine(line);
  }
});
