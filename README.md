# NEPSE Stock

A modern, working **non-broker** NEPSE app for Nepal — live market, every
listed scrip, watchlist, portfolio, price alerts and rule-based pattern
scores. Created by **Ravi Yadav** ([github.com/08raviyadav](https://github.com/08raviyadav)). MIT — see `LICENSE`.

> ⚠️ This app **cannot place buy/sell orders** (only a licensed broker via
> TMS can trade) and its AI Picks scores are **pattern summaries, not
> predictions or investment advice**. Data comes from
> [ShareSansar](https://www.sharesansar.com), an unofficial aggregator of
> NEPSE data, and can be delayed. Not affiliated with NEPSE or ShareSansar.

## Features

- **Market** — NEPSE index, breadth, turnover/shares/transactions, top
  gainers/losers/turnover, all sector indices.
- **Stocks** — every listed scrip (not just the day's traded ones; new
  listings appear automatically on directory refresh), search, sector
  filter, sorting.
- **Scrip detail** — open/high/low/LTP/VWAP/volume/turnover, 52-week range,
  120/180-day averages, ~180-session price-history chart with 20-day average,
  and a full 1–2 month outlook score with reasons.
- **AI Picks** — strongest uptrend/downtrend pattern scores (-100 to +100)
  across all traded scrips, with a clear not-advice warning.
- **Watchlist + price alerts** — stored on-device; alerts are checked
  whenever market data refreshes in the app.
- **Portfolio** — your lots (quantity + buy price) with live value and
  profit/loss. Stored only on your phone; this is not your Mero Share
  account and cannot apply for IPOs.
- Cream + orange design with a charcoal dark mode. Works offline with the
  last saved snapshot, clearly labelled with its date.

## Android APK

Download the signed APK from the GitHub Releases of this repo, or build it:

```sh
python3 tools/make-icons.py   # once, needs Pillow
bash android/build-apk.sh        # needs Android SDK + JDK 17+, no Gradle
```

This produces `android/NepseStock-<version>.apk`, signed with a persistent
keystore kept **outside** the repo at
`~/workspace/.nepse-stock-signing/nepse-stock.keystore` (override with
`NEPSE_STOCK_KEYSTORE`). Back that file up privately and never commit it —
Android only updates an installed app (keeping watchlist/portfolio data)
when the package name and signing certificate stay the same. Every release
must also increase `android:versionCode`.

GitHub Actions (`.github/workflows/build-apk.yml`) builds the APK on every
push. It signs with the `NEPSE_STOCK_KEYSTORE_B64` repo secret when present,
otherwise with a throwaway CI key (fine for testing, not for updates).

## Web version

Serve this folder with any static server and open `index.html`. Note:
browsers block the ShareSansar requests (CORS), so live data works in the
Android app; the web build is mainly for development of the UI/parsers.

## Tests

```sh
node tests/test_parse.mjs
```

Parser and scoring tests run against fixtures shaped like the real
ShareSansar pages (market, today's share price, company list).

## Data sources (fetched on-device, no server)

| Page | Used for |
|---|---|
| `sharesansar.com/market` | Indices, sub-indices, market summary |
| `sharesansar.com/today-share-price` | Every scrip traded in the latest session |
| `sharesansar.com/company-list?sector=…` | Full listed-scrip directory per sector |
| `sharesansar.com/company/<symbol>` + `company-price-history` | Price history for chart + outlook score |

There is no official public NEPSE API, so if ShareSansar changes its page
layout the app shows the last saved snapshot and says refresh failed,
instead of showing wrong numbers.
