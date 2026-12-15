// Paperhands engine — pure, dependency-free exit-signal logic.
// Exit Pressure Score (0–100, higher = stronger case to trim/exit):
//   Momentum decay      25  7d trend rolling over vs 24h/1h
//   Drawdown from peak  25  current price vs 7d sparkline high (or ATH fallback)
//   Volatility          20  stdev of sparkline log-returns, annualized-ish scale
//   Liquidity thinning  20  volume/market-cap ratio (log scale)
//   24h shock           10  absolute 24h move
// Missing inputs contribute a neutral midpoint and set partial=true.

const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function sparklineStats(prices) {
  if (!Array.isArray(prices) || prices.length < 2) return null;
  const clean = prices.filter((p) => isNum(p) && p > 0);
  if (clean.length < 2) return null;
  const high = Math.max(...clean);
  const low = Math.min(...clean);
  const last = clean[clean.length - 1];
  const rets = [];
  for (let i = 1; i < clean.length; i++) rets.push(Math.log(clean[i] / clean[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return { high, low, last, volatility: Math.sqrt(variance), points: clean.length };
}

export function momentumDecayScore(m) {
  // Strong positive 7d but fading 24h/1h = decay. Negative everywhere = high.
  if (!isNum(m.change7d) && !isNum(m.change24h)) return null;
  const c7 = isNum(m.change7d) ? m.change7d : 0;
  const c24 = isNum(m.change24h) ? m.change24h : 0;
  const c1 = isNum(m.change1h) ? m.change1h : 0;
  // Base from 7d trend: +50% or better -> 0, -50% or worse -> 100
  let s = clamp(50 - c7);
  // Rollover penalty: short-term turning against the weekly trend
  if (c7 > 0 && c24 < 0) s += Math.min(25, Math.abs(c24) * 2);
  if (c24 < 0 && c1 < 0) s += Math.min(15, Math.abs(c1) * 3);
  if (c24 > 5 && c1 > 0) s -= 10; // fresh strength relieves pressure
  return clamp(s);
}

export function drawdownScore(m, stats) {
  const price = m.price;
  if (!isNum(price) || price <= 0) return null;
  let peak = stats?.high;
  if (!isNum(peak) || peak <= 0) peak = m.ath;
  if (!isNum(peak) || peak <= 0) return null;
  const dd = Math.max(0, (1 - price / peak) * 100); // % below peak
  return clamp(dd * 1.6); // 62.5% drawdown saturates
}

export function volatilityScore(stats) {
  if (!stats) return null;
  // Hourly-ish sparkline steps: 0.5% stdev calm, 4%+ wild
  return clamp(((stats.volatility - 0.005) / 0.035) * 100);
}

export function liquidityScore(m) {
  if (!isNum(m.volume24h) || !isNum(m.marketCap) || m.marketCap <= 0) return null;
  const ratio = m.volume24h / m.marketCap;
  if (ratio <= 0) return 100;
  // log scale: ratio 1.0 -> 0, 0.001 -> 100
  return clamp((-Math.log10(ratio) / 3) * 100);
}

export function shockScore(m) {
  if (!isNum(m.change24h)) return null;
  return clamp(Math.abs(m.change24h) * 4); // 25% daily move saturates
}

export const WEIGHTS = { momentum: 25, drawdown: 25, volatility: 20, liquidity: 20, shock: 10 };

export function exitPressure(market) {
  const stats = sparklineStats(market.sparkline);
  const raw = {
    momentum: momentumDecayScore(market),
    drawdown: drawdownScore(market, stats),
    volatility: volatilityScore(stats),
    liquidity: liquidityScore(market),
    shock: shockScore(market),
  };
  let total = 0, partial = false;
  const factors = {};
  for (const [k, w] of Object.entries(WEIGHTS)) {
    const v = raw[k];
    if (v === null) partial = true;
    const used = v === null ? 50 : v;
    factors[k] = { score: Math.round(used * 10) / 10, weight: w, missing: v === null };
    total += (used * w) / 100;
  }
  const score = Math.round(total * 10) / 10;
  return { score, factors, partial, stats };
}

export function actionFor(score, pnlPct) {
  if (score >= 65) return 'Exit-watch';
  if (score >= 45) return 'Trim';
  if (isNum(pnlPct) && pnlPct <= -35 && score >= 35) return 'Trim';
  return 'Hold';
}

export function trailingStop(market, stats, score) {
  // Suggested trailing stop below the 7d peak; tighter as pressure rises.
  const peak = stats?.high ?? market.ath;
  if (!isNum(peak) || peak <= 0 || !isNum(market.price)) return null;
  const trailPct = score >= 65 ? 8 : score >= 45 ? 12 : 18;
  const stop = peak * (1 - trailPct / 100);
  return { stop, trailPct, breached: market.price <= stop };
}

export function evaluatePosition(position, market) {
  const { score, factors, partial, stats } = exitPressure(market);
  const entry = position.entryPrice;
  const sizeUsd = position.sizeUsd;
  const price = market.price;
  let pnlUsd = null, pnlPct = null, currentValue = null, units = null;
  if (isNum(entry) && entry > 0 && isNum(sizeUsd) && isNum(price)) {
    units = sizeUsd / entry;
    currentValue = units * price;
    pnlUsd = currentValue - sizeUsd;
    pnlPct = ((price - entry) / entry) * 100;
  }
  return {
    score, factors, partial, stats,
    action: actionFor(score, pnlPct),
    trailing: trailingStop(market, stats, score),
    pnlUsd, pnlPct, currentValue, units,
  };
}

export function portfolioSummary(rows) {
  // rows: [{position, evaluation}]
  let cost = 0, value = 0, counts = { Hold: 0, Trim: 0, 'Exit-watch': 0 };
  let weightedPressure = 0, weightBase = 0;
  for (const r of rows) {
    counts[r.evaluation.action] = (counts[r.evaluation.action] || 0) + 1;
    if (isNum(r.position.sizeUsd)) cost += r.position.sizeUsd;
    if (isNum(r.evaluation.currentValue)) {
      value += r.evaluation.currentValue;
      weightedPressure += r.evaluation.score * r.evaluation.currentValue;
      weightBase += r.evaluation.currentValue;
    }
  }
  return {
    cost, value,
    pnlUsd: value - cost,
    pnlPct: cost > 0 ? ((value - cost) / cost) * 100 : null,
    counts,
    avgPressure: weightBase > 0 ? weightedPressure / weightBase : null,
    positions: rows.length,
  };
}
