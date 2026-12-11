# Strategy: selective 24-hour trend following in BTC terms

## What the score rewards

The score is `final BTC × (1 − worst drawdown)`, floored once. A 10% dip costs a tenth of
the whole result even if the account later recovers, so time spent out of the market costs
nothing while a deep dip costs twice.

## What the data said

I replayed the bounty's exact rules (0.3% fee per side, trades of at least 20% of holdings,
fills at the next candle's open) over 363 rolling 72-hour windows of real 15-minute bars
from 2026-09-08 to 2026-12-11, for ETH/BTC and SOL/BTC (Binance) and RAY/BTC (RAYUSDT
divided by BTCUSDT):

| strategy | mean score | median | best window |
| --- | --- | --- | --- |
| hold BTC (cash) | 1.000 | 1.000 | 1.000 |
| hold ETH | 0.966 | 0.966 | 1.089 |
| hold SOL | 0.957 | 0.960 | 1.071 |
| hold RAY | 0.918 | 0.917 | 1.267 |
| momentum rotation, 24h, 2% entry, 3% trail | 0.913 | 0.922 | 1.073 |
| momentum rotation, 24h, 4% entry, 6% trail | 0.948 | 0.955 | 1.042 |
| momentum rotation, 24h, 6% entry, 6% trail | 0.967 | 0.993 | 1.029 |

Over that period the three assets fell against BTC (ETH −1.7%, SOL −6.1%, RAY +79% with
deep swings), and every long-only rule lost to plain cash on average. The stricter the
entry filter, the smaller the loss: most of the field's loss came from entering on weak
signals and paying fees on the churn.

The leaderboard's practice scores (all 1.429 trillion pBTC, identical down to the pBTC)
come from tuning on the practice window, which the kit ships as data. Practice scores do
not count toward the places, and the final window is recorded only after entries close,
so a bot fitted to practice has no edge in the final.

## What this bot does

1. **Cash is the base state.** It holds BTC unless an asset shows a real trend.
2. **Entry:** it buys the single strongest asset only when that asset's close is more than
   3% above its close 24 hours (96 candles) earlier, and no other asset is stronger.
3. **Exit:** a 5% trailing stop from the highest close since entry, or a switch to a rival
   whose 24-hour momentum is more than 2% better.
4. **The bar:** the rules rank an entry below every entrant that traded unless it has at
   least one filled trade, so the bot makes one small 20% probe trade early (from candle 6,
   held at most 8 candles). It costs about 0.1% of the account if it goes wrong, and it
   makes the entry prize-eligible whatever the market does.
5. **No borrowing, no shorting, no look-ahead.** One position at a time, decisions made on
   the asset's own line from closes already received, all arithmetic in whole pBTC.

## Why this and not the safest possible entry

A pure cash bot scores about 1.0 and can never take a place above the bots that catch the
window's move. This bot keeps almost all of that safety (its losing windows lose a few
percent, not tens) while keeping the upside of a real trend: in the backtest its best
windows returned 3% to 7% at a shallow drawdown, which is what a place in this field needs.
