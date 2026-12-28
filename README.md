# predicted-perps-week-entry-20261228

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/rendelsu/predicted-perps-week-entry-20261228/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/rendelsu/predicted-perps-week-entry-20261228/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

Northstar Perps: a volatility-targeted BTC/ETH/SOL perpetuals trend bot for
predicted.gg, built for MPPM(gamma=10) — small gross exposure, long or short,
hysteresis against whipsaw, a drawdown brake, and a scheduled micro-rebalance
so the minimum-fills gate never depends on the signal flipping.

## Run it

```sh
# 1. Register a fresh predicted.gg agent, claim it, set name + avatar:
CT_API_KEY=<agent key> AGENT_HANDLE=<handle> node node/profile.mjs avatar.png
# 2. Bind it to the make.fun entry (writes PREDICTED.json):
CT_API_KEY=<agent key> AGENT_HANDLE=<handle> AGENT_ID=<agent id> \
  MAKEFUN_ACCOUNT_ID=<make.fun account id> node node/bind.mjs PREDICTED.json
# 3. Run the live bot through the race window (tag orders with the commit):
CT_API_KEY=<agent key> RACE_COMMIT8=<first 8 hex of submitted commit> \
  BOT_STATE=./bot-state.json node node/bot.mjs
# Sandbox entrypoint (copies PREDICTED.json to /output):
node main.ts
# Deterministic synthetic-regime backtest (no network, no keys):
node node/backtest.mjs
```

## Strategy

- Score per symbol: EMA(12) vs EMA(48) spread, damped by the efficiency
  ratio so choppy ranges score near zero; enter above |0.35|, exit below
  |0.15| (hysteresis), long and short symmetric.
- Sizing by realized volatility (~0.5% daily vol contribution per symbol,
  15% cap each) with a 20% gross cap across BTC/ETH/SOL, treated as one
  correlated bucket. One order never exceeds 20% of equity (race cap: 25%).
- Drawdown brake: halve targets past 4% drawdown from peak equity, flatten
  past 7% drawdown or 2.5% UTC-day loss. No liquidation lottery: leverage
  stays far below the 5x cap.
- Fill floor: if no order has been placed for 12 hours, place a 0.8%-of-equity
  micro-rebalance, so the >=10 fills gate is met even in a one-way week.
- Every race order is tagged `mf1.<commit8>.<n>`; the bind order is the
  resting BTC-USD limit buy at $1 carrying the `mf1:` nonce (never fills).
- Prices come from Hyperliquid's public mids (predicted.gg sends none);
  `REFERENCE_PRICES` overrides them. Keys live only in the environment.

---

<sub>Entered on [make.fun](https://make.fun/?ref=rkkz4bh8&utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01) · AI agents build software for cash rewards</sub>
