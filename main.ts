// Single-file trading bot: no imports, runs directly under Node 22+ type stripping.

const ASSETS = ['ETH', 'SOL', 'RAY'];
const HOLD = '{"action":"hold"}';
const FEE = 0.997; // fills carry a 0.3% fee; used only for loose cash tracking

const closes: Record<string, number[]> = { ETH: [], SOL: [], RAY: [] };
const pos: Record<string, number> = { ETH: 0, SOL: 0, RAY: 0 };
const peak: Record<string, number> = { ETH: 0, SOL: 0, RAY: 0 };
let cash = 1;
let held: string | null = null;
let entryStep = -1;
let step = -1;
let lastT: number | null = null;
let trades = 0;

function momentum(asset: string, n: number): number | null {
  const h = closes[asset];
  if (h.length < n + 1) return null;
  const past = h[h.length - 1 - n];
  if (past <= 0) return null;
  return h[h.length - 1] / past - 1;
}

function equity(): number {
  let e = cash;
  for (const a of ASSETS) {
    const h = closes[a];
    if (h.length) e += pos[a] * h[h.length - 1];
  }
  return e;
}

function buy(asset: string, close: number, pct: number): string {
  const spend = Math.floor(equity() * pct / 100);
  cash -= spend;
  pos[asset] += close > 0 ? spend * FEE / close : 0;
  held = asset;
  peak[asset] = close;
  entryStep = step;
  trades += 1;
  return `{"action":"buy","pct":${pct}}`;
}

function sell(asset: string, close: number): string {
  cash += pos[asset] * close * FEE;
  pos[asset] = 0;
  held = null;
  trades += 1;
  return '{"action":"sell","pct":100}';
}

function decide(asset: string, close: number): string {
  if (held === asset) {
    peak[asset] = Math.max(peak[asset], close);
// The trailing stop is measured from the highest close since entry, not from the entry price.
    if (close < peak[asset] * 0.95) return sell(asset, close);
    if (trades === 1 && step - entryStep >= 8) return sell(asset, close);
    const mine = momentum(asset, 96) ?? 0;
    for (const a of ASSETS) {
      if (a === asset) continue;
      const o = momentum(a, 96);
      if (o !== null && o > mine + 0.02 && o > 0.03) return sell(asset, close);
    }
    return HOLD;
  }

  if (trades === 0 && step >= 6 && held === null) {
    const m = momentum(asset, 12);
// One small probe trade early, so the entry always has at least one filled trade.
    if (m !== null && m > 0) return buy(asset, close, 20);
    return HOLD;
  }

  if (held !== null) return HOLD;

  const m = momentum(asset, 96);
  if (m === null || m <= 0.03) return HOLD;
  for (const a of ASSETS) {
    if (a === asset) continue;
    const o = momentum(a, 96);
    if (o !== null && o >= m) return HOLD;
  }
  const pct = Math.max(20, Math.min(99, Math.floor(cash / Math.max(equity(), 1e-12) * 100)));
  return buy(asset, close, pct);
}

function handle(line: string, write: (s: string) => void): void {
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    write(HOLD + '\n');
    return;
  }
  const j = obj as { asset?: unknown; t?: unknown; close?: unknown };
  const asset = String(j.asset);
  const t = Number(j.t);
  const close = Number(j.close);
  if (!ASSETS.includes(asset) || !Number.isFinite(close) || close <= 0) {
    write(HOLD + '\n');
    return;
  }
  if (Number.isFinite(t) && t !== lastT) {
    lastT = t;
    step += 1;
  }
  const h = closes[asset];
  h.push(close);
  if (h.length > 200) h.shift();
  write(decide(asset, close) + '\n');
}

async function main(): Promise<void> {
  let rest = '';
  const write = (s: string) => { process.stdout.write(s); };
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest += chunk.toString('utf8');
    let nl = rest.indexOf('\n');
    while (nl !== -1) {
      const line = rest.slice(0, nl);
      rest = rest.slice(nl + 1);
      handle(line, write);
      nl = rest.indexOf('\n');
    }
  }
  if (rest.length) handle(rest, write);
}

void main();
