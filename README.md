[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/TejashPrakash/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/TejashPrakash/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger Mean-Reversion Bot

Entry for make.fun's "BTC Ledger: Trade 14 Assets, Keep the Most BTC" bounty: https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4

See [STRATEGY.md](STRATEGY.md) for the full decision logic.

## Strategy Summary
Stay in cash (BTC) nearly all the time. Enter only on strong mean-reversion signals: price well below its 20-candle rolling mean (z-score ≤ -2.5), with a falling-knife filter. Position size is exactly 20% (minimum). Exit at mean recovery, after 3 candles, or at -1.0% stop loss. Hard fallback at line 518 guarantees the bar if no signal fires.

## Files
- `main.ts` — The bot (Node 22+ runs TypeScript directly)
- `STRATEGY.md` — Detailed strategy description
- `LICENSE` — MIT license
- `.gitignore` — Ignored files

## Running Locally

### Prerequisites
- Node.js 22+ (runs TypeScript natively)

### Quick Test
```bash
# Single candle test (hold)
echo '{"asset":"ETH","t":1796084100000,"open":"1000000000000","high":"1010000000000","low":"990000000000","close":"995000000000","volume":"0"}' | node main.ts

# Expected output: {"action":"hold"}
```

### Full Grading (requires the kit)
```bash
cd /path/to/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4-kit
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/bot --driver process
```

## Protocol
- **Input**: One JSON line per 15-min candle on stdin: `{"asset":"ETH","t":<ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}` (prices in pBTC per unit)
- **Output**: One JSON line per input on stdout: `{"action":"hold"}` | `{"action":"buy","pct":N}` | `{"action":"sell","pct":N}` (N = 20..100 integer)
- Nothing else on either stream. Stdin closes after last line; bot exits.

## Scoring
- Score = floor(final_BTC × (1 - worst_drawdown)) pBTC
- Must have ≥1 filled trade to be ranked
- Two runs must be identical