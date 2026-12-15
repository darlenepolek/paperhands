import { evaluatePosition, portfolioSummary } from './engine.js?v=1';

const $ = (id) => document.getElementById(id);
const SAMPLE_MODE = new URLSearchParams(location.search).get('sample') === '1';
const LS_POS = 'paperhands.positions.v1';
const LS_KEY = 'paperhands.cgkey.v1';
const LS_CACHE = 'paperhands.markets.cache.v1';

let markets = new Map(); // id -> market
let positions = loadPositions();

function loadPositions() {
  if (SAMPLE_MODE) return samplePositions();
  try { return JSON.parse(localStorage.getItem(LS_POS)) || []; } catch { return []; }
}
function savePositions() { if (!SAMPLE_MODE) localStorage.setItem(LS_POS, JSON.stringify(positions)); }
function getKey() { try { return JSON.parse(localStorage.getItem(LS_KEY)); } catch { return null; } }

const fmtUsd = (v) => v == null ? '–' : (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 });
const fmtPrice = (v) => v == null ? '–' : '$' + v.toLocaleString('en-US', { maximumSignificantDigits: 6 });
const fmtPct = (v) => v == null ? '–' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sampleMarkets() {
  const mk = (id, name, symbol, price, c1, c24, c7, vol, mcap, ath, drift, amp) => ({
    id, name, symbol, image: '', price, change1h: c1, change24h: c24, change7d: c7,
    volume24h: vol, marketCap: mcap, ath, mint: null,
    sparkline: Array.from({ length: 168 }, (_, i) => Math.max(price * 0.05,
      price * (1 - drift * (167 - i) / 167) + Math.sin(i / 7) * price * amp + Math.sin(i * 2.7) * price * amp * 0.7)),
  });
  return [
    mk('solana', 'Solana', 'SOL', 182.4, 0.6, 3.2, 14.5, 3.1e9, 9.8e10, 294, 0.13, 0.012),
    mk('jupiter-exchange-solana', 'Jupiter', 'JUP', 0.412, -0.8, -4.6, 9.8, 8.4e7, 1.3e9, 2.0, 0.10, 0.035),
    mk('bonk', 'Bonk', 'BONK', 0.0000214, -2.4, -11.8, -32.0, 1.2e7, 1.7e9, 0.000059, -0.55, 0.05),
    mk('pyth-network', 'Pyth Network', 'PYTH', 0.096, 0.2, 1.1, -6.4, 2.2e7, 5.4e8, 1.15, -0.07, 0.02),
  ];
}
function samplePositions() {
  return [
    { id: 'sample-1', coinId: 'solana', entryPrice: 141.2, sizeUsd: 2000, sample: true },
    { id: 'sample-2', coinId: 'jupiter-exchange-solana', entryPrice: 0.365, sizeUsd: 750, sample: true },
    { id: 'sample-3', coinId: 'bonk', entryPrice: 0.000031, sizeUsd: 400, sample: true },
  ];
}

async function cgFetch(path) {
  const key = getKey();
  const base = key?.type === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
  const headers = {};
  if (key?.value) headers[key.type === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key'] = key.value;
  const res = await fetch(base + path, { headers });
  if (!res.ok) throw new Error('CoinGecko HTTP ' + res.status);
  return res.json();
}

async function loadMarkets() {
  if (SAMPLE_MODE) {
    markets = new Map(sampleMarkets().map((m) => [m.id, m]));
    $('sample-banner').hidden = false;
    $('data-status').textContent = 'SAMPLE DATA';
    render(); return;
  }
  // 5-minute cache to respect rate limits
  try {
    const cache = JSON.parse(localStorage.getItem(LS_CACHE));
    if (cache && Date.now() - cache.at < 5 * 60 * 1000) {
      markets = new Map(cache.rows.map((m) => [m.id, m]));
      $('data-status').textContent = 'CoinGecko · cached ' + new Date(cache.at).toLocaleTimeString();
      render(); return;
    }
  } catch { /* ignore */ }
  $('data-status').textContent = 'Loading CoinGecko…';
  try {
    const rows = [];
    for (const page of [1, 2]) {
      const data = await cgFetch(`/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=${page}&sparkline=true&price_change_percentage=1h,24h,7d`);
      rows.push(...data);
    }
    const mapped = rows.map((c) => ({
      id: c.id, name: c.name, symbol: (c.symbol || '').toUpperCase(), image: c.image || '',
      price: c.current_price, change1h: c.price_change_percentage_1h_in_currency,
      change24h: c.price_change_percentage_24h_in_currency, change7d: c.price_change_percentage_7d_in_currency,
      volume24h: c.total_volume, marketCap: c.market_cap, ath: c.ath,
      sparkline: c.sparkline_in_7d?.price || [], mint: null,
    }));
    markets = new Map(mapped.map((m) => [m.id, m]));
    localStorage.setItem(LS_CACHE, JSON.stringify({ at: Date.now(), rows: mapped }));
    $('data-status').textContent = `CoinGecko live · ${mapped.length} tokens · ${new Date().toLocaleTimeString()}`;
  } catch (e) {
    $('data-status').textContent = getKey()
      ? 'CoinGecko error: ' + e.message + ' — check your key'
      : 'Keyless limit hit — add a free CoinGecko Demo key via API Key, or open ?sample=1';
  }
  render();
}

async function resolveMint(coinId) {
  const m = markets.get(coinId);
  if (!m || m.mint !== null || SAMPLE_MODE) return;
  m.mint = ''; // mark attempted
  try {
    const d = await cgFetch(`/coins/${encodeURIComponent(coinId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
    m.mint = d.platforms?.solana || '';
    if (m.mint) render();
  } catch { /* Solscan link simply omitted */ }
}

function drawSpark(canvas, prices, up) {
  if (!canvas || !prices?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const min = Math.min(...prices), max = Math.max(...prices), span = max - min || 1;
  ctx.beginPath();
  prices.forEach((p, i) => {
    const x = (i / (prices.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((p - min) / span) * (h - 6);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.strokeStyle = up ? '#34d399' : '#fb7185'; ctx.lineWidth = 1.8; ctx.stroke();
}

const FACTOR_LABELS = { momentum: 'Momentum decay', drawdown: 'Drawdown', volatility: 'Volatility', liquidity: 'Liquidity', shock: '24h shock' };

function render() {
  // token datalist
  $('token-list').innerHTML = [...markets.values()]
    .map((m) => `<option value="${esc(m.symbol)} — ${esc(m.name)}"></option>`).join('');

  const rows = positions.map((p) => {
    const market = markets.get(p.coinId);
    return market ? { position: p, market, evaluation: evaluatePosition(p, market) } : null;
  }).filter(Boolean);

  const s = portfolioSummary(rows);
  $('kpi-positions').textContent = s.positions;
  $('kpi-cost').textContent = fmtUsd(s.cost);
  $('kpi-value').textContent = fmtUsd(s.value);
  const pnlEl = $('kpi-pnl');
  pnlEl.textContent = s.positions ? `${fmtUsd(s.pnlUsd)} (${fmtPct(s.pnlPct)})` : '–';
  pnlEl.className = s.pnlUsd >= 0 ? 'up' : 'down';
  $('kpi-pressure').textContent = s.avgPressure == null ? '–' : s.avgPressure.toFixed(1) + ' / 100';
  $('kpi-signals').textContent = s.positions ? `${s.counts.Hold} Hold · ${s.counts.Trim} Trim · ${s.counts['Exit-watch']} Exit` : '–';

  $('empty-state').hidden = rows.length > 0;
  $('positions').innerHTML = rows.map(({ position: p, market: m, evaluation: ev }) => `
    <article class="pos-card" data-coin="${esc(m.id)}">
      <div class="pos-top">
        <div class="pos-id">
          ${m.image ? `<img src="${esc(m.image)}" alt="">` : ''}
          <div>
            <h3>${esc(m.name)} <small>${esc(m.symbol)}${p.sample ? ' · SAMPLE' : ''}</small></h3>
            <small>Entry ${fmtPrice(p.entryPrice)} · Size ${fmtUsd(p.sizeUsd)}${ev.partial ? ' · partial data' : ''}</small>
            ${m.mint ? `<br><a href="https://solscan.io/token/${esc(m.mint)}" target="_blank" rel="noopener">View mint on Solscan ↗</a>` : ''}
          </div>
        </div>
        <span class="signal ${ev.action}">${ev.action}</span>
      </div>
      <canvas class="spark" data-spark="${esc(m.id)}"></canvas>
      <div class="pos-grid">
        <div><span>Price</span><strong>${fmtPrice(m.price)}</strong></div>
        <div><span>Value</span><strong>${fmtUsd(ev.currentValue)}</strong></div>
        <div><span>PnL</span><strong class="${ev.pnlUsd >= 0 ? 'up' : 'down'}">${fmtUsd(ev.pnlUsd)} (${fmtPct(ev.pnlPct)})</strong></div>
        <div><span>1h / 24h / 7d</span><strong>${fmtPct(m.change1h)} / ${fmtPct(m.change24h)} / ${fmtPct(m.change7d)}</strong></div>
      </div>
      <div class="pressure">
        <div class="pos-foot" style="margin:0 0 6px"><span>Exit pressure</span><b>${ev.score.toFixed(1)} / 100</b></div>
        <div class="pressure-bar"><div class="pressure-fill" style="width:${ev.score}%"></div></div>
        <div class="factors">
          ${Object.entries(ev.factors).map(([k, f]) => `
            <div class="factor">${FACTOR_LABELS[k]} (w${f.weight})<b>${f.missing ? 'no data' : f.score.toFixed(0)}</b>
            <div class="mini"><i style="width:${f.score}%"></i></div></div>`).join('')}
        </div>
      </div>
      <div class="pos-foot">
        <span>${ev.trailing ? `Trailing stop ${fmtPrice(ev.trailing.stop)} (−${ev.trailing.trailPct}% from 7d peak)${ev.trailing.breached ? ' · <b class="down">BREACHED</b>' : ''}` : 'Trailing stop unavailable'}</span>
        <button type="button" data-remove="${esc(p.id)}">Remove</button>
      </div>
    </article>`).join('');

  document.querySelectorAll('canvas[data-spark]').forEach((c) => {
    const m = markets.get(c.dataset.spark);
    drawSpark(c, m?.sparkline, (m?.change7d ?? 0) >= 0);
  });
  document.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => {
    positions = positions.filter((p) => p.id !== b.dataset.remove);
    savePositions(); render();
  }));
  rows.forEach(({ market }) => resolveMint(market.id));
}

$('btn-add').addEventListener('click', () => {
  const raw = $('f-token').value.trim().toLowerCase();
  const entry = parseFloat($('f-entry').value);
  const size = parseFloat($('f-size').value);
  const market = [...markets.values()].find((m) =>
    raw === m.symbol.toLowerCase() || raw === `${m.symbol.toLowerCase()} — ${m.name.toLowerCase()}` || raw === m.name.toLowerCase() || raw === m.id);
  if (!market) { $('form-error').textContent = 'Pick a token from the list (market data must be loaded).'; return; }
  if (!(entry > 0) || !(size > 0)) { $('form-error').textContent = 'Entry price and size must be positive numbers.'; return; }
  $('form-error').textContent = '';
  positions.push({ id: 'p' + Date.now(), coinId: market.id, entryPrice: entry, sizeUsd: size });
  savePositions(); render();
});
$('btn-clear').addEventListener('click', () => { positions = []; savePositions(); render(); });
$('btn-refresh').addEventListener('click', () => { localStorage.removeItem(LS_CACHE); loadMarkets(); });

$('btn-wallet').addEventListener('click', async () => {
  const provider = window.phantom?.solana || window.solana;
  if (!provider?.isPhantom) { $('wallet-note').textContent = 'Phantom not detected in this browser.'; return; }
  try {
    const res = await provider.connect(); // public key only — never a signature
    const pk = res.publicKey.toString();
    $('btn-wallet').textContent = pk.slice(0, 4) + '…' + pk.slice(-4);
    $('wallet-note').innerHTML = `Wallet <a href="https://solscan.io/account/${pk}" target="_blank" rel="noopener" style="color:var(--teal)">view on Solscan ↗</a> (read-only)`;
  } catch { $('wallet-note').textContent = 'Wallet connection declined.'; }
});

const dlg = $('settings-dialog');
$('btn-settings').addEventListener('click', () => {
  const k = getKey();
  if (k) { $('key-type').value = k.type; $('key-value').value = k.value; }
  dlg.showModal();
});
$('key-save').addEventListener('click', () => {
  const value = $('key-value').value.trim();
  if (value) localStorage.setItem(LS_KEY, JSON.stringify({ type: $('key-type').value, value }));
  dlg.close(); localStorage.removeItem(LS_CACHE); loadMarkets();
});
$('key-clear').addEventListener('click', () => {
  localStorage.removeItem(LS_KEY); $('key-value').value = ''; dlg.close();
  localStorage.removeItem(LS_CACHE); loadMarkets();
});

loadMarkets();
