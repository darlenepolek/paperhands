# Paperhands — Know When to Fold — Exit Timing for Solana Positions

Paperhands answers the question every Solana trader asks too late: **"Should I still be holding this?"**
Enter your positions (token, entry price, size in USD) and Paperhands pulls live CoinGecko data for the
Solana ecosystem, computes unrealized PnL, and scores each position's **Exit Pressure (0–100)** with a
fully transparent formula — then labels it **Hold**, **Trim**, or **Exit-watch** and suggests a
trailing stop. No black box: every factor is shown on the card.

Built for the **Trading & Financial Markets** track of the CoinGecko × Superteam **Long Tail Hackathon**.

![Paperhands dashboard](screenshots/desktop-main.png)

## Quick start

Zero build, zero dependencies. Serve the folder with any static server:

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

- **Live data:** click **API Key** and paste a free CoinGecko Demo key (or an Analyst/Pro key).
  The key is stored only in your browser's localStorage and sent only to CoinGecko.
  Keyless requests may work briefly but are heavily rate-limited; the app says so plainly if blocked.
- **Preview without a key:** open `?sample=1` for a clearly labeled fictional SAMPLE preview.
- **Tests:** `node --test engine.test.mjs` (18 tests, pure logic in `engine.js`).

Your positions persist in localStorage only. Nothing is uploaded anywhere.

## The Exit Pressure formula

| Factor | Weight | What it measures |
|---|---|---|
| Momentum decay | 25 | 7d trend rolling over: short-term (24h/1h) turning against the weekly trend |
| Drawdown from peak | 25 | Current price vs the 7-day sparkline high (ATH fallback) |
| Volatility | 20 | Standard deviation of sparkline log-returns |
| Liquidity thinning | 20 | 24h volume / market cap on a log scale — thin books are hard to exit |
| 24h shock | 10 | Absolute 24-hour move |

Signals: **Hold** below 45, **Trim** 45–64, **Exit-watch** 65+. A position down more than 35% from
entry escalates to Trim from a score of 35. The suggested trailing stop trails the 7-day peak by
18% / 12% / 8% as pressure rises, and flags **BREACHED** when price falls through it.
Missing inputs contribute a neutral midpoint and the card is flagged "partial data" — never silently faked.

## How CoinGecko is used

CoinGecko is the data core, not a ticker. `/coins/markets` with the `solana-ecosystem` category
(sparkline + 1h/24h/7d changes, volume, market cap, ATH) powers the token picker, every position card,
and all five Exit Pressure factors. `/coins/{id}` resolves each token's Solana mint address for Solscan
links. Responses are cached 5 minutes in localStorage to respect rate limits; Demo and Analyst/Pro
keys are both supported (`x-cg-demo-api-key` / `x-cg-pro-api-key`).

## How Solana is used

Paperhands is Solana-native: the universe is the CoinGecko `solana-ecosystem` category, each position
links to its SPL mint on Solscan, and the optional Phantom connect reads the **public key only** to
link your wallet on Solscan. The app never requests a signature or a transaction — it is a read-only
decision tool for people who already hold Solana positions.

## Screenshots

- `screenshots/desktop-main.png` — portfolio summary + position cards with signals
- `screenshots/position-detail.png` — factor breakdown and trailing stop
- `screenshots/mobile.png` — mobile layout

## Disclosure

Built 15 Dec 2026 during the Long Tail Hackathon. All code in this repo was written fresh for this
entry. Sample mode (`?sample=1`) uses clearly labeled fictional positions and prices; live mode uses
real CoinGecko data. Signals are decision support, not financial advice.

Data by CoinGecko · Powered by Solana

## License

MIT
