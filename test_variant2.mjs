import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';

const VARIANTS = [
  { name: "z-2.5", z: 2.5 },
  { name: "z-2.6", z: 2.6 },
  { name: "z-2.7", z: 2.7 },
  { name: "z-2.8", z: 2.8 },
  { name: "z-2.9", z: 2.9 },
  { name: "z-3.0", z: 3.0 },
  { name: "z-3.1", z: 3.1 },
  { name: "z-3.2", z: 3.2 },
];

const variantName = process.argv[2];
if (!variantName) {
  console.log("Usage: node test_variant2.mjs <variant-name>");
  console.log("Available:", VARIANTS.map(v => v.name).join(", "));
  process.exit(1);
}

const variant = VARIANTS.find(v => v.name === variantName);
if (!variant) {
  console.log("Unknown variant:", variantName);
  process.exit(1);
}

const template = readFileSync('main.ts', 'utf8');

const newContent = template
  .replace(/const Z_THRESHOLD = [\d.]+;/, `const Z_THRESHOLD = ${variant.z};`);

writeFileSync('main.ts', newContent);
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
