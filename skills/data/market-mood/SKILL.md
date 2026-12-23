---
name: market-mood
description: Daily mention counts and sentiment index for a ticker, as an extra input next to price-based regime and sentiment work.
category: data
version: 1.0.0
tags: [sentiment, mentions, alternative-data, daily]
---

# Market Mood

## When to Activate

- The user asks how much a ticker is being talked about, or whether the talk is bullish or bearish
- A `/market-regime` run or a sentiment study needs a crowd-attention input next to price and volatility features

## Data

`market-mood.js` in this folder reads two daily series from the
[AssetFeed market data API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=everything-claude-trading):

- `mentions`: mentions of the asset per UTC day
- `index`: AssetFeed Sentiment Index, 0 (very bearish) to 100 (very bullish)

It needs Node 18 or later and an API key in the `ASSETFEED_API_KEY` environment variable.
Do not print the key or write it into files.

```bash
# from the plugin root
node skills/data/market-mood/market-mood.js AAPL
node skills/data/market-mood/market-mood.js bitcoin crypto
```

The second argument is `stock` (default), `etf`, `crypto`, `forex` or `commodity`.
Stocks and ETFs take a ticker, crypto and commodities a slug, forex a pair such as `EUR-USD`.

## Reading the Output

| Field | Meaning |
|-------|---------|
| `mentions.ratio` | Latest day divided by the average of comparable earlier days: all of them for crypto, otherwise weekdays with weekdays and weekends with weekends |
| `mentions.compared_days` | How many days are in that average. `ratio` is `null` when there are none |
| `index.latest` | Sentiment on the latest day with data |
| `index.change` | Latest minus the first day in the window that has a value, in index points |
| `days` | Both series by date, `null` where a day is missing or has too few posts to tell |
| `unavailable` | Series the API has no data for on this asset |

A `null` sentiment day is not a zero and not bearish. The summaries skip it.

Always state the `date` next to a value. The data lags, so the latest point can be
the day before yesterday. Do not call it today's mood.

## Limitations

- The window is 7 days: enough to see a jump in attention, too short for z-scores,
  regime labels or a backtest.
- Mention counts say how much an asset is discussed, not why. Check the news before
  reading a spike as sentiment.
- This is context, not a trading signal, and it carries no prices.
- No look-ahead: a value for day D is only usable after D has ended and the value is published.
