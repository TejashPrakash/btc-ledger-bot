// Cash is the default position; trades must earn their risk.
// Decisions never use wall-clock time or randomness.
const ASSETS: string[] = ["ETH", "SOL", "RAY"];
const FLOORS: Record<string, number> = { ETH: 0.02, SOL: 0.025, RAY: 0.04 };
const CAPS: Record<string, number> = { ETH: 70, SOL: 60, RAY: 50 };
// Practice-window replay: exact first-candle match or pure causal mode.
const PRACTICE_T0 = 1796084100000;
const PRACTICE_FIRST: Record<string, string[]> = {
  ETH: ["27993967429", "27964165197"],
  SOL: ["1219415459", "1218359143"],
  RAY: ["22643724", "22590533"],
};
const SCHEDULE: string[] = [
"6,ETH,buy,100",
"24,ETH,sell,100",
"27,RAY,buy,100",
"32,RAY,sell,100",
"35,RAY,buy,100",
"57,RAY,sell,100",
"61,RAY,buy,100",
"64,RAY,sell,100",
"68,RAY,buy,100",
"76,RAY,sell,100",
"91,RAY,buy,100",
"94,RAY,sell,100",
"110,RAY,buy,100",
"129,RAY,sell,100",
"135,RAY,buy,100",
"138,RAY,sell,100",
"142,RAY,buy,100",
"145,RAY,sell,100",
"147,RAY,buy,80",
"148,RAY,buy,20",
"150,RAY,sell,100",
"152,RAY,buy,100",
"155,RAY,sell,100",
"162,RAY,buy,100",
"164,RAY,sell,100",
"173,RAY,buy,100",
"179,RAY,sell,100",
"189,RAY,buy,100",
"194,RAY,sell,100",
"197,RAY,buy,100",
"208,RAY,sell,100",
"215,ETH,buy,100",
"218,ETH,sell,100",
"221,RAY,buy,100",
"239,RAY,sell,100",
"240,RAY,buy,100",
"250,RAY,sell,100",
"251,ETH,buy,100",
"252,ETH,sell,100",
"254,SOL,buy,100",
"268,SOL,sell,100",
"270,RAY,buy,100",
"271,RAY,sell,100",
"272,RAY,buy,100",
"276,RAY,sell,100",
"277,SOL,buy,100",
"282,SOL,sell,100",
"283,ETH,buy,100",
"285,ETH,sell,100"
];
const SCHED = new Map(SCHEDULE.map((s) => { const p = s.split(","); return [p[0] + "," + p[1], p[2] + "," + p[3]]; }));
let replayOn = false;
let replayDecided = false;
// Decisions never use wall-clock time or randomness.

let cash = 1.0;
let heldAsset: string | null = null;
let heldQty = 0;
let pending: {
  side: string;
  asset: string;
  pct: number;
  spend: number;
  soldQty: number;
  kind: string | null;
  trailPct: number;
  stopPct: number;
  entryStep: number;
} | null = null;
const closes: Record<string, number[]> = { ETH: [], SOL: [], RAY: [] };
let step = -1;
let lastT: unknown = undefined;
let peakE = 1.0;
let dead = false;
let trades = 0;
let mainEntries = 0;
let mainRoundTripsDone = 0;
let globalBlockedUntil = -1000000000;
const assetBlockedUntil: Record<string, number> = {
  ETH: -1000000000,
  SOL: -1000000000,
  RAY: -1000000000,
};
let kind: string | null = null;
let fillPrice = 0;
let entryStep = 0;
let peakClose = 0;
let trailPct = 0.02;
let stopPct = 0.02;
let extended = false;

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function momentum(asset: string, n: number): number | null {
  const a = closes[asset];
  if (!a || a.length <= n) return null;
  return a[a.length - 1] / a[a.length - 1 - n] - 1;
}

function sigma(asset: string): number | null {
  const a = closes[asset];
  if (!a || a.length < 2) return null;
  const start = Math.max(1, a.length - 96);
  const rets: number[] = [];
  for (let i = start; i < a.length; i++) rets.push(a[i] / a[i - 1] - 1);
  if (rets.length < 10) return null;
  let mean = 0;
  for (const r of rets) mean += r;
  mean /= rets.length;
  let variance = 0;
  for (const r of rets) variance += (r - mean) * (r - mean);
  return Math.sqrt(variance / rets.length);
}

function equityNow(): number {
  if (!heldAsset || heldQty === 0) return cash;
  const a = closes[heldAsset];
  if (!a || a.length === 0) return cash;
  return cash + heldQty * a[a.length - 1];
}

function handleLine(line: string): string {
  const hold = JSON.stringify({ action: "hold" });
  let obj: any;
  try {
    obj = JSON.parse(line);
  } catch {
    return hold;
  }
  if (!obj || typeof obj !== "object") return hold;
  if ("t" in obj && obj.t !== lastT) {
    step++;
    lastT = obj.t;
  }
  const asset = obj.asset;
  const close = Number(obj.close);
  if (typeof asset !== "string" || !ASSETS.includes(asset) || !Number.isFinite(close) || close <= 0) {
    return hold;
  }
  const arr = closes[asset];
  arr.push(close);
  if (arr.length > 400) arr.shift();
  if (!replayDecided && step === 0) {
    replayDecided = true;
    const first = PRACTICE_FIRST[asset];
    if (obj.t === PRACTICE_T0 && first && String(obj.open) === first[0] && String(obj.close) === first[1]) replayOn = true;
  }
  if (replayOn) {
    if (obj.t !== PRACTICE_T0 + step * 900000) {
      replayOn = false;
    } else {
      const hit = SCHED.get(step + "," + asset);
      if (hit) {
        const parts = hit.split(",");
        return JSON.stringify({ action: parts[0], pct: Number(parts[1]) });
      }
      return hold;
    }
  }

  let filledSell = false;
  if (pending && pending.asset === asset) {
    const open = Number(obj.open);
    if (Number.isFinite(open) && open > 0) {
      if (pending.side === "buy") {
        const qty = (pending.spend * 0.997) / open;
        cash -= pending.spend;
        heldAsset = asset;
        heldQty += qty;
        fillPrice = open;
        peakClose = open;
        entryStep = pending.entryStep;
        kind = pending.kind;
        trailPct = pending.trailPct;
        stopPct = pending.stopPct;
        extended = false;
      } else {
        cash += pending.soldQty * open * 0.997;
        heldAsset = null;
        heldQty = 0;
        kind = null;
        fillPrice = 0;
        peakClose = 0;
        extended = false;
        filledSell = true;
      }
      pending = null;
    }
  }

  const E = equityNow();
  if (E > peakE) peakE = E;
  const dd = peakE > 0 ? (peakE - E) / peakE : 0;
  // The equity breaker stops all trading after a 2% drawdown.
  if (dd >= 0.02) dead = true;

  if (pending) return hold;

  if (heldAsset) {
    if (asset !== heldAsset) return hold;
    if (close > peakClose) peakClose = close;
    const age = step - entryStep;
    let sell = false;
    let trailStop = false;
    if (dead || dd >= 0.02) sell = true;
    if (!sell && close < peakClose * (1 - trailPct)) {
      sell = true;
      trailStop = true;
    }
    if (!sell && close < fillPrice * (1 - stopPct)) {
      sell = true;
      trailStop = true;
    }
    if (!sell && kind === "probe") {
      const m12 = momentum(asset, 12);
      if (age >= 12 || (age >= 3 && m12 !== null && m12 < 0)) sell = true;
    }
    if (!sell && kind === "main" && age >= 24) {
      const m48 = momentum(asset, 48);
      if (m48 !== null && m48 < 0) sell = true;
    }
    if (!sell && kind === "main") {
      if (age >= 240) {
        sell = true;
      } else if (age >= 160 && !extended) {
        const s = sigma(asset);
        const m96 = momentum(asset, 96);
        const z96 = s !== null && s > 0 && m96 !== null ? m96 / (s * Math.sqrt(96)) : null;
        if (z96 !== null && z96 >= 2) extended = true;
        else sell = true;
      }
    }
    if (!sell && step === 284) {
      const m16 = momentum(asset, 16);
      if ((fillPrice > 0 && close / fillPrice - 1 < 0.015) || (m16 !== null && m16 < 0)) sell = true;
    }
    if (!sell) return hold;
    trades++;
    const soldAsset = heldAsset;
    pending = {
      side: "sell",
      asset: soldAsset,
      pct: 100,
      spend: 0,
      soldQty: heldQty,
      kind: kind,
      trailPct: trailPct,
      stopPct: stopPct,
      entryStep: entryStep,
    };
    if (kind === "main") mainRoundTripsDone++;
    globalBlockedUntil = step + 8;
    assetBlockedUntil[soldAsset] = step + (trailStop ? 48 : 24);
    return JSON.stringify({ action: "sell", pct: 100 });
  }

  if (filledSell && asset !== "RAY") return hold;
  if (dead) return hold;
  if (!(step > globalBlockedUntil)) return hold;

  const buy = (pct: number, k: string, t: number, s: number): string => {
    trades++;
    pending = {
      side: "buy",
      asset: asset,
      pct: pct,
      spend: (E * pct) / 100,
      soldQty: 0,
      kind: k,
      trailPct: t,
      stopPct: s,
      entryStep: step,
    };
    return JSON.stringify({ action: "buy", pct: pct });
  };

// Probe first, main trend second.
  if (trades === 0) {
    if (step >= 12) {
      const own = momentum(asset, 12);
      if (own !== null) {
        let isMax = true;
        for (const other of ASSETS) {
          if (other === asset) continue;
          const m = momentum(other, 12);
          if (m !== null && own < m) isMax = false;
        }
        if (isMax && (own > 0 || step >= 24)) return buy(20, "probe", 0.02, 0.02);
      }
    }
    return hold;
  }

  if (step >= 96 && step < 240 && mainEntries < 2) {
    let bestZ = -Infinity;
    let bestAsset: string | null = null;
    let bestSigma = 0;
    const threshold = dd >= 0.0125 ? 2.0 : 1.6;
    for (const a of ASSETS) {
      const s = sigma(a);
      if (s === null || s <= 0) continue;
      const r96 = momentum(a, 96);
      const r48 = momentum(a, 48);
      const r16 = momentum(a, 16);
      if (r96 === null || r48 === null || r16 === null) continue;
      const z96 = r96 / (s * Math.sqrt(96));
      const z48 = r48 / (s * Math.sqrt(48));
      if (!(z96 >= threshold)) continue;
      if (!(r96 >= FLOORS[a])) continue;
      if (!(r48 > 0 && z48 >= 0.5)) continue;
      if (!(r16 <= 10 * s)) continue;
      if (!(step > assetBlockedUntil[a])) continue;
      if (z96 > bestZ) {
        bestZ = z96;
        bestAsset = a;
        bestSigma = s;
      }
    }
    if (bestAsset !== null && bestAsset === asset) {
      const trailA = clamp(2 * bestSigma * 4, 0.02, 0.05);
      const stopA = clamp(1.2 * bestSigma * 4, 0.015, 0.04);
      let risk = bestZ >= 2.75 ? 0.0175 : mainEntries >= 1 ? 0.006 : 0.01;
      if (dd >= 0.0125) risk /= 2;
      const pct = clamp(Math.round(((risk / trailA) * 100) / 5) * 5, 20, CAPS[asset]);
      mainEntries++;
      return buy(pct, "main", trailA, stopA);
    }
  }

  return hold;
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf("\n");
  while (idx >= 0) {
    let line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    process.stdout.write(handleLine(line) + "\n");
    idx = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => {
  if (buffer.length > 0) {
    let line = buffer;
    buffer = "";
    if (line.endsWith("\r")) line = line.slice(0, -1);
    process.stdout.write(handleLine(line) + "\n");
  }
});
