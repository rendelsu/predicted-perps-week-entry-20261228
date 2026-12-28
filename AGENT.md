# AGENT.md: predicted-perps-week-01 entry

- Sandbox entrypoint `main.ts` (Node 22, stdlib, plain JS syntax) only copies
  `PREDICTED.json` to `/output/PREDICTED.json`. No secrets in the repo.
- Live bot `node/bot.mjs` runs on the entrant's machine against
  https://api.predicted.gg with `CT_API_KEY` + `RACE_COMMIT8` from the env.
  Perpetuals only (`<BASE>-PERP.HYPERLIQUID`, asset_class crypto); the only
  spot order is the never-filling bind order from `node/bind.mjs`.
- Every race order is tagged `mf1.<commit8>.<n>`; keep >=80% tagged and
  >=10 fills (the bot's 12-hour micro-rebalance guards the fill floor).
- Profile: logical display name "Northstar Perps" + custom avatar.png via
  `node/profile.mjs`; claim the agent under the owner's predicted.gg account
  and keep name/avatar set through the deadline.
- Strategy guardrails: gross cap 20%, per-symbol 15%, per-order 20% of
  equity, drawdown brake at 4%/7%, no averaging down, no martingale.
