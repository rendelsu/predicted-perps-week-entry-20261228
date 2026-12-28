// Northstar Perps: live crypto perpetuals bot for predicted-perps-week-01.
// Runs on the entrant's own machine against https://api.predicted.gg.
// Scoring is MPPM(gamma=10) over daily splits, so variance is punished hard:
// this bot keeps gross exposure small, sizes by realized volatility, only
// trades a trend that is efficient (not chop), can go short, and brakes on
// drawdown. It also guarantees the >=10 fills gate with a tiny scheduled
// rebalance instead of hoping the signal flips often enough.
//
// Env: CT_API_KEY (required, never commit), RACE_COMMIT8 (required),
// PREDICTED_API_URL/CT_API_URL, TRADE_SYMBOLS, POLL_INTERVAL_SEC (default
// 300), GROSS_CAP (default 0.20), MAX_SYMBOL_FRAC (default 0.15),
// RACE_END_ISO (default 2027-01-02T23:48:00Z), BOT_STATE (state file path),
// REFERENCE_PRICES ("SYM=PRICE,..." override), DRY_RUN=1, ONCE=1.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ASSET_CLASS = "crypto";
const ENTER_SCORE = 0.35; // hysteresis: enter above this...
const EXIT_SCORE = 0.15; // ...leave below this, so noise cannot flip us
const REBALANCE_BAND = 0.02; // ignore target changes under 2% of equity (fee bleed)
const MAX_ORDER_FRAC = 0.2; // race rule caps one order at 25% of equity
const FILL_FLOOR_HOURS = 12; // one small order at least this often
const MICRO_FRAC = 0.008; // 0.8% of equity: cheap insurance for min_fills

function envNum(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

async function apiJson(base, key, path, init) {
  const opts = init || {};
  const res = await fetch(base.replace(/\/+$/, "") + path, {
    method: opts.method || "GET",
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(30000),
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: "Bearer " + key,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error("HTTP " + res.status + " " + path + ": " + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}

// predicted.gg sends no market prices; Hyperliquid's public mids need no key.
async function publicPrices(symbols) {
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "allMids" }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("price source HTTP " + res.status);
  const mids = await res.json();
  const out = new Map();
  for (const s of symbols) {
    const coin = s.replace(/-PERP\.HYPERLIQUID$/, "");
    const mid = Number(mids[coin]);
    if (Number.isFinite(mid) && mid > 0) out.set(s, mid);
  }
  return out;
}

function referencePrices() {
  const out = new Map();
  const raw = (process.env.REFERENCE_PRICES || "").trim();
  if (!raw) return out;
  for (const pair of raw.split(",")) {
    const idx = pair.lastIndexOf("=");
    if (idx < 1) continue;
    const v = Number(pair.slice(idx + 1));
    if (Number.isFinite(v) && v > 0) out.set(pair.slice(0, idx).trim(), v);
  }
  return out;
}

function loadState(path) {
  const fresh = { seq: Math.floor(Date.now() / 1000), peakEquity: 0, dayKey: "", dayStartEquity: 0, lastOrderAt: 0, orders: 0, side: {}, history: {} };
  if (!path || !existsSync(path)) return fresh;
  try {
    return Object.assign(fresh, JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return fresh;
  }
}

function saveState(state) {
  if (!state.path) return;
  const copy = Object.assign({}, state);
  delete copy.path;
  writeFileSync(state.path, JSON.stringify(copy));
}

// Trend score in [-1, 1]: EMA spread scaled by price, damped by the
// efficiency ratio so a choppy range (much travel, no progress) scores ~0.
function trendScore(prices) {
  if (prices.length < 50) return null;
  let fast = prices[0];
  let slow = prices[0];
  for (const p of prices) {
    fast += (2 / 13) * (p - fast);
    slow += (2 / 49) * (p - slow);
  }
  const window = prices.slice(-49);
  let travel = 0;
  for (let i = 1; i < window.length; i++) travel += Math.abs(window[i] - window[i - 1]);
  const er = travel > 0 ? Math.abs(window[window.length - 1] - window[0]) / travel : 0;
  const spread = (fast - slow) / (0.004 * prices[prices.length - 1]);
  return Math.tanh(spread) * Math.min(1, er * 3);
}

// Realized daily volatility from the last day of log returns.
function dailyVol(prices, pollSec) {
  const rets = [];
  for (let i = Math.max(1, prices.length - 288); i < prices.length; i++) {
    rets.push(Math.log(prices[i] / prices[i - 1]));
  }
  if (rets.length < 12) return 0.03;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
  const perDay = (24 * 3600) / pollSec;
  return Math.sqrt(variance * perDay) || 0.03;
}

async function placeOrder(state, symbol, side, notionalUsd, qtyText) {
  state.seq += 1;
  const clientOrderId = "mf1." + state.commit8 + "." + state.seq;
  const body = {
    client_order_id: clientOrderId,
    symbol,
    asset_class: ASSET_CLASS,
    side,
    type: "market",
    time_in_force: "gtc",
  };
  if (qtyText) body.qty = qtyText;
  else body.notional = notionalUsd.toFixed(2);
  if (state.dryRun) {
    console.log("[dry-run] " + side + " " + symbol + " " + JSON.stringify(body));
    state.orders += 1;
    state.lastOrderAt = Date.now();
    return true;
  }
  try {
    const accepted = await apiJson(state.base, state.key, "/v1/orders", { method: "POST", body });
    const status = (accepted.order && accepted.order.status) || "accepted";
    console.log(new Date().toISOString() + " " + side + " " + symbol + " id=" + clientOrderId + " status=" + status);
    state.orders += 1;
    state.lastOrderAt = Date.now();
    return true;
  } catch (err) {
    console.error(new Date().toISOString() + " " + symbol + " order refused: " + err.message);
    return false;
  }
}

async function step(state) {
  const account = await apiJson(state.base, state.key, "/v1/account");
  const posList = await apiJson(state.base, state.key, "/v1/positions");
  const equity = Number(account.equity);
  if (!Number.isFinite(equity) || equity <= 0) throw new Error("equity unavailable");
  const positions = new Map();
  for (const p of posList.items || []) {
    positions.set(String(p.symbol), { qty: Number(p.qty || 0), qtyText: String(p.qty || "0") });
  }

  // Drawdown brake state: peak equity and UTC day-start equity.
  state.peakEquity = Math.max(state.peakEquity || 0, equity);
  const today = new Date().toISOString().slice(0, 10);
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.dayStartEquity = equity;
  }
  const drawdown = state.peakEquity > 0 ? 1 - equity / state.peakEquity : 0;
  const dayLoss = state.dayStartEquity > 0 ? 1 - equity / state.dayStartEquity : 0;
  let brake = 1;
  if (drawdown > 0.07 || dayLoss > 0.025) brake = 0; // flatten, protect the week
  else if (drawdown > 0.04) brake = 0.5;

  let prices;
  try {
    prices = state.reference.size ? state.reference : await publicPrices(state.symbols);
  } catch (err) {
    console.error("price source failed, cycle skipped: " + err.message);
    return;
  }

  const targets = new Map();
  for (const symbol of state.symbols) {
    const price = prices.get(symbol);
    if (!price) continue;
    const hist = state.history[symbol] || [];
    hist.push(price);
    if (hist.length > 576) hist.shift();
    state.history[symbol] = hist;
    const score = trendScore(hist);
    if (score === null) continue; // warming up: hold what we have
    let side = state.side[symbol] || 0;
    if (side === 0 && Math.abs(score) > ENTER_SCORE) side = score > 0 ? 1 : -1;
    else if (side !== 0 && Math.abs(score) < EXIT_SCORE) side = 0;
    else if (side !== 0 && Math.sign(score) !== side && Math.abs(score) > ENTER_SCORE) side = Math.sign(score);
    state.side[symbol] = side;
    // Volatility target: ~0.5% daily vol contribution per symbol at most.
    const volFrac = Math.min(state.maxSymbolFrac, 0.005 / Math.max(dailyVol(hist, state.pollSec), 0.008));
    targets.set(symbol, side * volFrac * Math.min(1, Math.abs(score) + 0.3) * brake);
  }
  // BTC/ETH/SOL are one correlated bucket: cap gross, not just each leg.
  let gross = 0;
  for (const t of targets.values()) gross += Math.abs(t);
  if (gross > state.grossCap) {
    for (const [s, t] of targets) targets.set(s, (t * state.grossCap) / gross);
  }

  let ordered = false;
  for (const symbol of state.symbols) {
    if (!targets.has(symbol)) continue;
    const price = prices.get(symbol);
    const pos = positions.get(symbol) || { qty: 0, qtyText: "0" };
    const currentFrac = (pos.qty * price) / equity;
    let deltaFrac = targets.get(symbol) - currentFrac;
    if (Math.abs(deltaFrac) < REBALANCE_BAND) continue;
    // Split anything over the per-order cap; each leg stays under 25%.
    while (Math.abs(deltaFrac) >= REBALANCE_BAND) {
      const leg = Math.sign(deltaFrac) * Math.min(Math.abs(deltaFrac), MAX_ORDER_FRAC);
      const closing = targets.get(symbol) === 0 && Math.abs(leg) >= Math.abs(currentFrac) - 1e-9;
      const ok = await placeOrder(
        state,
        symbol,
        leg > 0 ? "buy" : "sell",
        Math.abs(leg) * equity,
        closing ? String(Math.abs(pos.qty)) : null,
      );
      if (!ok) break;
      ordered = true;
      deltaFrac -= leg;
      if (closing) break;
    }
  }

  // Fill floor: the gate needs >=10 fills. A quiet trend must not starve it,
  // so after FILL_FLOOR_HOURS without an order, nudge the first symbol by
  // MICRO_FRAC toward its current side (or open a tiny probe if flat).
  const hoursSinceOrder = (Date.now() - (state.lastOrderAt || 0)) / 3600000;
  const raceEnd = Date.parse(state.raceEndIso);
  if (!ordered && brake > 0 && hoursSinceOrder >= FILL_FLOOR_HOURS && Date.now() < raceEnd - 3600000) {
    const symbol = state.symbols.find((s) => prices.get(s));
    if (symbol) {
      const pos = positions.get(symbol) || { qty: 0 };
      const side = pos.qty < 0 ? "sell" : "buy";
      await placeOrder(state, symbol, side, MICRO_FRAC * equity, null);
    }
  }
  saveState(state);
  console.log(
    new Date().toISOString() + " equity=" + equity.toFixed(2) + " dd=" + (drawdown * 100).toFixed(2) +
      "% brake=" + brake + " orders=" + state.orders +
      " targets=" + JSON.stringify(Object.fromEntries([...targets].map(([s, t]) => [s, Number(t.toFixed(3))]))),
  );
}

async function main() {
  const key = (process.env.CT_API_KEY || "").trim();
  if (!key) throw new Error("CT_API_KEY is required (never commit it)");
  const commit8 = (process.env.RACE_COMMIT8 || "").trim().toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error("RACE_COMMIT8 must be 8 hex chars of the submitted commit");
  const state = loadState(process.env.BOT_STATE || "");
  state.path = process.env.BOT_STATE || "";
  state.base = process.env.PREDICTED_API_URL || process.env.CT_API_URL || "https://api.predicted.gg";
  state.key = key;
  state.commit8 = commit8;
  state.symbols = (process.env.TRADE_SYMBOLS || "BTC-PERP.HYPERLIQUID,ETH-PERP.HYPERLIQUID,SOL-PERP.HYPERLIQUID")
    .split(",").map((s) => s.trim()).filter(Boolean);
  state.pollSec = Math.max(30, envNum("POLL_INTERVAL_SEC", 300));
  state.grossCap = Math.min(0.75, envNum("GROSS_CAP", 0.20));
  state.maxSymbolFrac = Math.min(0.25, envNum("MAX_SYMBOL_FRAC", 0.15));
  state.raceEndIso = process.env.RACE_END_ISO || "2027-01-02T23:48:00Z";
  state.reference = referencePrices();
  state.dryRun = process.env.DRY_RUN === "1";
  console.log("Northstar Perps starting symbols=" + state.symbols.join(",") + " grossCap=" + state.grossCap + " dryRun=" + state.dryRun);
  for (;;) {
    try {
      await step(state);
    } catch (err) {
      console.error(new Date().toISOString() + " cycle error: " + err.message);
    }
    if (process.env.ONCE === "1") break;
    await new Promise((r) => setTimeout(r, state.pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

export { trendScore, dailyVol };
