import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sparklineStats, momentumDecayScore, drawdownScore, volatilityScore,
  liquidityScore, shockScore, exitPressure, actionFor, trailingStop,
  evaluatePosition, portfolioSummary,
} from './engine.js';

const calm = {
  price: 100, change1h: 0.4, change24h: 3, change7d: 18,
  volume24h: 5e8, marketCap: 1e9, ath: 130,
  sparkline: Array.from({ length: 168 }, (_, i) => 85 + i * 0.09),
};
const crashing = {
  price: 20, change1h: -3, change24h: -18, change7d: -55,
  volume24h: 1e5, marketCap: 5e7, ath: 200,
  sparkline: Array.from({ length: 168 }, (_, i) => 90 - i * 0.42 + Math.sin(i) * 3),
};

test('sparklineStats computes high/low/volatility', () => {
  const s = sparklineStats([10, 12, 11, 15]);
  assert.equal(s.high, 15); assert.equal(s.low, 10); assert.equal(s.last, 15);
  assert.ok(s.volatility > 0);
});
test('sparklineStats rejects junk', () => {
  assert.equal(sparklineStats(null), null);
  assert.equal(sparklineStats([5]), null);
  assert.equal(sparklineStats([0, -1]), null);
});
test('momentum decay: strong uptrend scores low', () => {
  assert.ok(momentumDecayScore(calm) < 35);
});
test('momentum decay: crash scores high', () => {
  assert.ok(momentumDecayScore(crashing) > 80);
});
test('momentum rollover penalized', () => {
  const roll = momentumDecayScore({ change7d: 40, change24h: -8, change1h: -1 });
  const steady = momentumDecayScore({ change7d: 40, change24h: 2, change1h: 0.5 });
  assert.ok(roll > steady + 10);
});
test('drawdown from sparkline peak', () => {
  const s = sparklineStats([100, 80, 50]);
  assert.equal(drawdownScore({ price: 50 }, s), 80);
  assert.equal(drawdownScore({ price: 100 }, s), 0);
});
test('drawdown falls back to ATH', () => {
  assert.ok(drawdownScore({ price: 50, ath: 100 }, null) > 0);
  assert.equal(drawdownScore({ price: 50 }, null), null);
});
test('volatility score bounds', () => {
  assert.equal(volatilityScore({ volatility: 0.001 }), 0);
  assert.equal(volatilityScore({ volatility: 0.09 }), 100);
  assert.equal(volatilityScore(null), null);
});
test('liquidity: thin volume scores high', () => {
  assert.ok(liquidityScore(crashing) > 80);
  assert.ok(liquidityScore(calm) < 20);
  assert.equal(liquidityScore({ volume24h: 1, marketCap: 0 }), null);
});
test('shock score saturates at 25% move', () => {
  assert.equal(shockScore({ change24h: -25 }), 100);
  assert.equal(shockScore({ change24h: 2 }), 8);
  assert.equal(shockScore({}), null);
});
test('exit pressure: calm < crashing, both in 0..100', () => {
  const a = exitPressure(calm), b = exitPressure(crashing);
  assert.ok(a.score >= 0 && a.score < 40);
  assert.ok(b.score > 65 && b.score <= 100);
  assert.equal(a.partial, false);
});
test('missing inputs flag partial and use midpoint', () => {
  const r = exitPressure({ price: 10 });
  assert.equal(r.partial, true);
  assert.ok(r.score > 0 && r.score < 100);
});
test('action thresholds', () => {
  assert.equal(actionFor(70, 10), 'Exit-watch');
  assert.equal(actionFor(50, 10), 'Trim');
  assert.equal(actionFor(20, 10), 'Hold');
  assert.equal(actionFor(40, -40), 'Trim'); // deep loss escalates
});
test('trailing stop tightens with pressure and detects breach', () => {
  const stats = { high: 100 };
  const loose = trailingStop({ price: 95 }, stats, 20);
  const tight = trailingStop({ price: 95 }, stats, 80);
  assert.ok(tight.stop > loose.stop);
  assert.equal(trailingStop({ price: 85 }, stats, 80).breached, true);
  assert.equal(trailingStop({ price: 95 }, null, 20), null);
});
test('evaluatePosition PnL math', () => {
  const ev = evaluatePosition({ entryPrice: 50, sizeUsd: 1000 }, { ...calm, price: 75 });
  assert.equal(ev.units, 20);
  assert.equal(ev.currentValue, 1500);
  assert.equal(ev.pnlUsd, 500);
  assert.equal(ev.pnlPct, 50);
});
test('evaluatePosition handles missing entry', () => {
  const ev = evaluatePosition({}, calm);
  assert.equal(ev.pnlUsd, null);
  assert.ok(['Hold', 'Trim', 'Exit-watch'].includes(ev.action));
});
test('portfolioSummary aggregates', () => {
  const rows = [
    { position: { sizeUsd: 1000 }, evaluation: evaluatePosition({ entryPrice: 50, sizeUsd: 1000 }, { ...calm, price: 75 }) },
    { position: { sizeUsd: 500 }, evaluation: evaluatePosition({ entryPrice: 40, sizeUsd: 500 }, crashing) },
  ];
  const s = portfolioSummary(rows);
  assert.equal(s.cost, 1500);
  assert.equal(s.positions, 2);
  assert.ok(s.value > 0);
  assert.equal(s.counts.Hold + s.counts.Trim + s.counts['Exit-watch'], 2);
  assert.ok(s.avgPressure >= 0 && s.avgPressure <= 100);
});
test('portfolioSummary empty', () => {
  const s = portfolioSummary([]);
  assert.equal(s.cost, 0); assert.equal(s.pnlPct, null); assert.equal(s.avgPressure, null);
});
