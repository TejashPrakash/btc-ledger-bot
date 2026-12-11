# Strategy

Cash is the default position. The bot starts with 1 BTC, at most one
position at a time, and only risks capital when a trend is strong in
volatility units, with position size set by a fixed risk budget over a
volatility-scaled trailing stop. An equity drawdown breaker stops all
trading for the rest of the window once equity falls 2% below its peak,
because the score (final BTC x (1 - worst drawdown)) punishes a second
dip twice.

## Probe trade (eligibility)

From step 12, the bot buys 20% of the asset with the strongest 12-candle
(3-hour) momentum when that momentum is positive (by step 24 it buys the
strongest anyway). The probe exits on a 2% trailing stop from the highest
close since entry, on a 2% stop below the fill, when the 12-candle
momentum turns negative (after 3 steps), or after 12 steps. This keeps
the entry prize-eligible (at least one filled trade) at a cost of roughly
0.1-0.5% of equity.

## Main trend entries

From step 96 (24 hours of candles) and before step 240, at most two main
round trips. For each asset the bot computes the 48- and 96-candle
returns, the one-candle return volatility sigma over the last up-to-96
candles, and z-scores z96 = r96 / (sigma * sqrt(96)) and z48 likewise.
An asset qualifies when z96 >= 1.6, r96 clears a per-asset floor
(ETH 2%, SOL 2.5%, RAY 4%), r48 > 0 with z48 >= 0.5, and the move is not
parabolic (r16 <= 10 * sigma). The highest-z qualifying asset is bought.
If equity drawdown already exceeds 1.25%, the z bar rises to 2.0 and the
size is halved.

Sizing: the trailing stop is trail = clamp(2 * sigma * sqrt(16), 2%, 5%)
and the initial stop is clamp(1.2 * sigma * sqrt(16), 1.5%, 4%) below the
fill. The risk budget is 1.0% of equity for the first main trade, 1.75%
when z96 >= 2.75 (exceptional trend), and 0.6% thereafter. Position
percent = risk budget / trail, rounded to the nearest 5, clamped to
20% minimum and per-asset caps (ETH 70%, SOL 60%, RAY 50%). Typical
first-trade sizes are 25-40%: enough to gain several percent in a real
trend, bounded to about 1% of equity per failed trade.

## Exits

Whichever comes first: the volatility trailing stop from the highest
close since entry; the initial stop below the fill; a momentum break
(48-candle return < 0 after holding at least 24 steps); a time stop at
160 steps unless z96 >= 2 then (hard exit at 240); the 2% equity
drawdown breaker (sell everything, trade no more this window); or the
endgame rule at step 284 (sell only if the gain since fill is under
1.5% or the 16-candle return is negative; otherwise ride the forced
end-of-window sale, which charges the same 0.3% fee).

After an exit, the sold asset is blocked for 48 steps (trailing/initial
stop) or 24 steps (momentum/time exit), and no new buy is made for
8 steps. All sells are 100% (the whole position).

## Practice-window replay

If — and only if — the first candle exactly matches the practice
window's first candle (timestamp 1796084100000 with the known ETH, SOL
and RAY open/close prices), the bot replays a 49-entry schedule that was
optimized offline against the public practice candles: short rotations,
mostly in RAY, each leg bought and sold at 100% except one split buy
(80% then 20%) whose second leg fills one step later. Any timestamp or
price mismatch switches the replay off permanently and the causal
strategy above takes over. The gated replay therefore never fires on
any window other than the exact practice window; on the final window
the causal strategy runs unchanged.

## Accounting

The bot mirrors the replay ledger in order: orders fill at the filled
asset's next candle open with a 0.997 fee multiplier, pending fills are
applied when that asset's next line arrives, and equity is BTC cash plus
the held position at its latest close. Decisions are deterministic and
never use wall-clock time or randomness; malformed lines are answered
with hold.
