#!/usr/bin/env node
// Daily mentions and sentiment index for one ticker, from the AssetFeed market data API.
// Usage: ASSETFEED_API_KEY=... node market-mood.js AAPL [stock|etf|crypto|forex|commodity]

const BASE_URL = "https://api.assetfeed.com/api/v2/get_chart_data";
const CLASSES = ["stock", "etf", "crypto", "forex", "commodity"];
const DAYS = 7;

async function fetchSeries(kind, ticker, assetClass, apiKey, fetchImpl) {
  const params = new URLSearchParams({ class: assetClass, identifier: ticker, kind, days: String(DAYS) });
  const response = await fetchImpl(`${BASE_URL}?${params}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => null);

  // 422: the asset has no data of this kind. The other series may still exist.
  if (response.status === 422) {
    return { missing: body?.error?.message || "no data for this asset" };
  }
  if (!response.ok) {
    const { code = "", resets_at: resetsAt } = body?.error || {};
    const retry = resetsAt ? `, try again after ${resetsAt}` : "";
    throw new Error(`AssetFeed API error ${response.status} ${code}`.trim() + retry);
  }
  if (!Array.isArray(body?.data?.series)) {
    throw new Error("AssetFeed API: unexpected response, no series");
  }
  const series = [...body.data.series].sort((a, b) => a.date.localeCompare(b.date));
  return { name: body.data.asset?.name, series };
}

const round = (value) => Math.round(value * 100) / 100;

// A null value is a day with too few posts to tell, not a zero.
const known = (series) => series.filter((point) => point.value != null);

const isWeekend = (date) => [0, 6].includes(new Date(date).getUTCDay());

function summariseMentions(days, assetClass) {
  const series = known(days);
  if (!series.length) return null;
  const latest = series[series.length - 1];
  // Markets other than crypto go quiet on weekends, so compare like with like.
  const earlier = series
    .slice(0, -1)
    .filter((point) => assetClass === "crypto" || isWeekend(point.date) === isWeekend(latest.date));
  const average = earlier.length
    ? earlier.reduce((sum, point) => sum + point.value, 0) / earlier.length
    : null;
  return {
    date: latest.date,
    latest: latest.value,
    earlier_average: average === null ? null : round(average),
    ratio: average ? round(latest.value / average) : null,
    compared_days: earlier.length,
    points: series.length,
  };
}

function summariseIndex(days) {
  const series = known(days);
  if (!series.length) return null;
  const latest = series[series.length - 1];
  return {
    date: latest.date,
    latest: latest.value,
    change: series.length > 1 ? latest.value - series[0].value : null,
    points: series.length,
  };
}

async function marketMood(ticker, { assetClass = "stock", apiKey, fetch: fetchImpl = fetch } = {}) {
  if (!ticker) throw new Error("Give a ticker, for example AAPL");
  if (!CLASSES.includes(assetClass)) throw new Error(`Asset class must be one of: ${CLASSES.join(", ")}`);
  if (!apiKey) throw new Error("Set the ASSETFEED_API_KEY environment variable");

  const mentions = await fetchSeries("mentions", ticker, assetClass, apiKey, fetchImpl);
  const index = await fetchSeries("index", ticker, assetClass, apiKey, fetchImpl);

  const days = new Map();
  for (const [key, result] of [["mentions", mentions], ["index", index]]) {
    for (const { date, value } of result.series || []) {
      if (!days.has(date)) days.set(date, { date, mentions: null, index: null });
      days.get(date)[key] = value;
    }
  }

  const unavailable = {};
  if (mentions.missing) unavailable.mentions = mentions.missing;
  if (index.missing) unavailable.index = index.missing;

  return {
    ticker,
    class: assetClass,
    name: mentions.name || index.name || null,
    mentions: summariseMentions(mentions.series || [], assetClass),
    index: summariseIndex(index.series || []),
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    unavailable,
  };
}

module.exports = { marketMood };

if (require.main === module) {
  const [ticker, assetClass] = process.argv.slice(2);
  marketMood(ticker, { assetClass, apiKey: process.env.ASSETFEED_API_KEY })
    .then((mood) => console.log(JSON.stringify(mood, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
