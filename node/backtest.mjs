// Deterministic synthetic-regime backtest for Northstar Perps (no network).
// Hourly correlated BTC/ETH/SOL-like assets with regime-switching drift
// (trend up/down, sideways, volatile, crash), 7-day races, fees on traded
// notional. Compares a long-only 15%-per-symbol moving-average baseline
// against this bot's long/short vol-target design at several gross caps.
// Synthetic data proves risk behaviour, not live edge: read it that way.
let seed = 42;
function rand() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function gauss() {
  let u = 0;
  let v = 0;
  while (!u) u = rand();
  while (!v) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function race(mode, grossCap, feeBps) {
  const regimes = [[0.01, 0.025], [-0.012, 0.035], [0, 0.015], [0.003, 0.05], [-0.02, 0.06]];
  let reg = Math.floor(rand() * 3);
  const prices = [100, 100, 100];
  const betas = [1, 1.15, 1.35];
  const idio = [0.008, 0.012, 0.02];
  const hist = [[], [], []];
  const pos = [0, 0, 0];
  const side = [0, 0, 0];
  const emaF = [null, null, null];
  const emaS = [null, null, null];
  let equity = 1;
  let peak = 1;
  let fills = 0;
  let lastOrderH = -99;
  const dayEq = [1];
  for (let h = 0; h < 24 * 7; h++) {
    if (rand() < 1 / 72) reg = Math.floor(rand() * regimes.length);
    const shock = regimes[reg][0] / 24 + gauss() * regimes[reg][1] / Math.sqrt(24);
    const rets = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      rets[i] = betas[i] * shock + gauss() * idio[i] / Math.sqrt(24);
      prices[i] *= Math.exp(rets[i]);
      hist[i].push(prices[i]);
      emaF[i] = emaF[i] === null ? prices[i] : emaF[i] + (2 / 13) * (prices[i] - emaF[i]);
      emaS[i] = emaS[i] === null ? prices[i] : emaS[i] + (2 / 49) * (prices[i] - emaS[i]);
    }
    equity *= 1 + pos[0] * rets[0] + pos[1] * rets[1] + pos[2] * rets[2];
    peak = Math.max(peak, equity);
    if (h % 24 === 23) dayEq.push(equity);
    if (h < 48) continue;
    const targets = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const closes = hist[i].slice(-49);
      let travel = 0;
      for (let j = 1; j < closes.length; j++) travel += Math.abs(closes[j] - closes[j - 1]);
      const er = travel > 0 ? Math.abs(closes[closes.length - 1] - closes[0]) / travel : 0;
      const score = Math.tanh((emaF[i] - emaS[i]) / (0.004 * prices[i])) * Math.min(1, er * 3);
      if (mode === "baseline") {
        targets[i] = emaF[i] > emaS[i] && Math.abs(emaF[i] - emaS[i]) / emaS[i] > 0.004 ? 0.15 : 0;
      } else {
        if (side[i] === 0 && Math.abs(score) > 0.35) side[i] = score > 0 ? 1 : -1;
        else if (side[i] !== 0 && Math.abs(score) < 0.15) side[i] = 0;
        targets[i] = side[i] * 0.15 * Math.min(1, Math.abs(score) + 0.3);
      }
    }
    if (mode !== "baseline") {
      const gross = Math.abs(targets[0]) + Math.abs(targets[1]) + Math.abs(targets[2]);
      if (gross > grossCap) for (let i = 0; i < 3; i++) targets[i] *= grossCap / gross;
      const dd = 1 - equity / peak;
      if (dd > 0.07) targets.fill(0);
      else if (dd > 0.04) for (let i = 0; i < 3; i++) targets[i] *= 0.5;
    }
    let traded = 0;
    for (let i = 0; i < 3; i++) {
      const d = targets[i] - pos[i];
      if (Math.abs(d) > 0.02) {
        traded += Math.abs(d);
        pos[i] = targets[i];
        fills += 1;
        lastOrderH = h;
      }
    }
    if (mode !== "baseline" && h - lastOrderH >= 12 && h < 24 * 7 - 6) {
      pos[0] += pos[0] >= 0 ? 0.008 : -0.008;
      traded += 0.008;
      fills += 1;
      lastOrderH = h;
    }
    equity *= 1 - traded * feeBps / 10000;
  }
  let g = 0;
  for (let i = 0; i + 1 < dayEq.length; i++) g += Math.pow(dayEq[i + 1] / dayEq[i], -9);
  g /= dayEq.length - 1;
  return { mppm: (365 / -9) * Math.log(g), ret: equity - 1, fills };
}

function median(xs) {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

for (const fee of [5, 10]) {
  for (const [mode, cap] of [["baseline", 0], ["northstar", 0.2], ["northstar", 0.3], ["northstar", 0.45]]) {
    seed = 42;
    const out = [];
    for (let i = 0; i < 200; i++) out.push(race(mode, cap, fee));
    console.log(
      "fee" + fee + "bps " + mode + " cap" + cap +
      ": MPPM med " + median(out.map((o) => o.mppm)).toFixed(3) +
      " ret med " + (median(out.map((o) => o.ret)) * 100).toFixed(2) + "%" +
      " fills med " + median(out.map((o) => o.fills)) +
      " P(MPPM>0) " + (out.filter((o) => o.mppm > 0).length / out.length).toFixed(2),
    );
  }
}
