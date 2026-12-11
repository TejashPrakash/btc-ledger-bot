// Variant testing helper - run this to quickly test parameter changes
// Usage: edit the PARAMS object below, then run: node cli/makefun.mjs grade-local --kit . --bot "C:/Make Fun/work/btc/ledger" --driver process

const VARIANTS = [
  // { name: "baseline", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "z-2.0", z: 2.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "z-2.2", z: 2.2, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "z-2.8", z: 2.8, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "z-3.0", z: 3.0, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "window-16", z: 2.5, window: 16, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "window-18", z: 2.5, window: 18, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "window-22", z: 2.5, window: 22, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "window-24", z: 2.5, window: 24, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "maxHold-2", z: 2.5, window: 20, maxHold: 2, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "maxHold-4", z: 2.5, window: 20, maxHold: 4, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "maxHold-5", z: 2.5, window: 20, maxHold: 5, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "stopLoss-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -0.5, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "stopLoss-1.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.5, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "stopLoss-2.0", z: 2.5, window: 20, maxHold: 3, stopLoss: -2.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "position-30", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 30, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "position-40", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 40, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "noFallingKnife-false", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: false },
  // { name: "fallbackRatio-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.5, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "fallbackRatio-0.7", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.7, fallbackMaxHold: 2, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "fallbackMaxHold-1", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 1, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "fallbackMaxHold-3", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 3, fallbackStop: -1.0, noFallingKnife: true },
  // { name: "fallbackStop-0.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -0.5, noFallingKnife: true },
  // { name: "fallbackStop-1.5", z: 2.5, window: 20, maxHold: 3, stopLoss: -1.0, positionPct: 20, fallbackRatio: 0.6, fallbackMaxHold: 2, fallbackStop: -1.5, noFallingKnife: true },
];

console.log("Edit this file to select a variant, then apply to main.ts and grade.");
console.log("Available variants:", VARIANTS.map(v => v.name).join(", "));
