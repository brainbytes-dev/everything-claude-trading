const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { marketMood } = require("./market-mood");

// Seven daily points ending the day before yesterday, as the API can lag.
const DATES = [8, 7, 6, 5, 4, 3, 2].map((ago) =>
  new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10)
);
const MENTIONS = [100, 120, 80, 100, 90, 110, 250];
const INDEX = [48, 50, 47, 52, 55, 58, 64];

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });

const chart = (kind, values, dates = DATES) =>
  reply(200, {
    success: true,
    data: {
      asset: { class: "stock", identifier: "AAPL", name: "Apple" },
      kind,
      unit: kind === "mentions" ? "mentions per day" : "index",
      days: 7,
      series: values.map((value, i) => ({ date: dates[i], value })),
    },
    meta: null,
  });

const fakeFetch = (responses, calls = []) => async (url, options) => {
  calls.push({ url: new URL(url), options });
  return responses[new URL(url).searchParams.get("kind")];
};

const both = () => ({ mentions: chart("mentions", MENTIONS), index: chart("index", INDEX) });

test("requests 7 days of both series with the key in the header", async () => {
  const calls = [];
  await marketMood("AAPL", { apiKey: "test-key", fetch: fakeFetch(both(), calls) });

  assert.deepStrictEqual(calls.map((c) => c.url.searchParams.get("kind")), ["mentions", "index"]);
  for (const { url, options } of calls) {
    assert.strictEqual(url.origin + url.pathname, "https://api.assetfeed.com/api/v2/get_chart_data");
    assert.strictEqual(url.searchParams.get("class"), "stock");
    assert.strictEqual(url.searchParams.get("identifier"), "AAPL");
    assert.strictEqual(url.searchParams.get("days"), "7");
    assert.strictEqual(options.headers.Authorization, "Bearer test-key");
  }
});

test("summarises the latest day that arrived against the earlier days", async () => {
  const mood = await marketMood("AAPL", { assetClass: "crypto", apiKey: "k", fetch: fakeFetch(both()) });

  assert.strictEqual(mood.name, "Apple");
  assert.deepStrictEqual(mood.mentions, {
    date: DATES[6],
    latest: 250,
    earlier_average: 100,
    ratio: 2.5,
    compared_days: 6,
    points: 7,
  });
  assert.deepStrictEqual(mood.index, { date: DATES[6], latest: 64, change: 16, points: 7 });
  assert.strictEqual(mood.days.length, 7);
  assert.deepStrictEqual(mood.days[0], { date: DATES[0], mentions: 100, index: 48 });
});

// Wednesday to the next Tuesday, with a quiet weekend. Invented numbers.
const WEEK = ["2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-10"];
const QUIET_WEEKEND = [1000, 900, 1100, 200, 220, 950, 1050];

const mentionsUpTo = async (end, assetClass) => {
  const responses = {
    mentions: chart("mentions", QUIET_WEEKEND.slice(0, end), WEEK),
    index: chart("index", INDEX.slice(0, end), WEEK),
  };
  return (await marketMood("AAPL", { assetClass, apiKey: "k", fetch: fakeFetch(responses) })).mentions;
};

test("does not read a normal weekend as a drop in attention", async () => {
  const sunday = await mentionsUpTo(5, "stock");
  assert.strictEqual(sunday.ratio, 1.1);
  assert.strictEqual(sunday.compared_days, 1);

  const saturday = await mentionsUpTo(4, "stock");
  assert.strictEqual(saturday.ratio, null);
  assert.strictEqual(saturday.compared_days, 0);
});

test("does not let a quiet weekend inflate a weekday", async () => {
  const tuesday = await mentionsUpTo(7, "stock");
  assert.strictEqual(tuesday.earlier_average, 987.5);
  assert.strictEqual(tuesday.ratio, 1.06);
  assert.strictEqual(tuesday.compared_days, 4);
});

test("compares all days for crypto, which trades on weekends", async () => {
  assert.strictEqual((await mentionsUpTo(7, "crypto")).compared_days, 6);
});

const moodOfIndex = async (values) => {
  const responses = { mentions: chart("mentions", MENTIONS), index: chart("index", values) };
  return marketMood("AAPL", { apiKey: "k", fetch: fakeFetch(responses) });
};

test("skips null sentiment days instead of counting them as zero", async () => {
  const mood = await moodOfIndex([null, 40, 44, null, 46, 52, null]);

  assert.deepStrictEqual(mood.index, { date: DATES[5], latest: 52, change: 12, points: 4 });
  assert.strictEqual(mood.days[3].index, null);
  assert.strictEqual(mood.days[6].index, null);
});

test("gives no sentiment summary when every day is null", async () => {
  const mood = await moodOfIndex([null, null, null, null, null, null, null]);
  assert.strictEqual(mood.index, null);
});

test("passes the asset class through", async () => {
  const calls = [];
  await marketMood("bitcoin", { assetClass: "crypto", apiKey: "k", fetch: fakeFetch(both(), calls) });
  assert.strictEqual(calls[0].url.searchParams.get("class"), "crypto");
});

test("keeps the series on their own dates when one lags", async () => {
  const responses = {
    mentions: chart("mentions", MENTIONS),
    index: chart("index", INDEX.slice(0, 6)),
  };
  const mood = await marketMood("AAPL", { apiKey: "k", fetch: fakeFetch(responses) });

  assert.strictEqual(mood.index.date, DATES[5]);
  assert.strictEqual(mood.mentions.date, DATES[6]);
  assert.strictEqual(mood.days[6].index, null);
});

test("reports a series the asset has no data for and keeps the other", async () => {
  const responses = {
    mentions: chart("mentions", MENTIONS),
    index: reply(422, { success: false, error: { message: "No index for this asset." } }),
  };
  const mood = await marketMood("AAPL", { apiKey: "k", fetch: fakeFetch(responses) });

  assert.strictEqual(mood.index, null);
  assert.strictEqual(mood.mentions.latest, 250);
  assert.deepStrictEqual(mood.unavailable, { index: "No index for this asset." });
});

test("does not invent comparisons from empty, single or zero data", async () => {
  const responses = {
    mentions: chart("mentions", [0, 0, 5]),
    index: chart("index", [60]),
  };
  const mood = await marketMood("AAPL", { apiKey: "k", fetch: fakeFetch(responses) });
  assert.strictEqual(mood.mentions.ratio, null);
  assert.strictEqual(mood.index.change, null);

  const empty = { mentions: chart("mentions", []), index: chart("index", []) };
  const none = await marketMood("AAPL", { apiKey: "k", fetch: fakeFetch(empty) });
  assert.strictEqual(none.mentions, null);
  assert.strictEqual(none.index, null);
  assert.deepStrictEqual(none.days, []);
});

test("fails with the status and error code, never the key", async () => {
  const limit = reply(429, {
    success: false,
    error: { code: "example_code", message: "x", resets_at: "2027-01-01T00:00:00Z" },
  });
  await assert.rejects(
    marketMood("AAPL", { apiKey: "secret-key", fetch: fakeFetch({ mentions: limit }) }),
    (error) => {
      assert.match(error.message, /429 example_code/);
      assert.match(error.message, /2027-01-01T00:00:00Z/);
      assert.doesNotMatch(error.message, /secret-key/);
      return true;
    }
  );
});

test("rejects a response without a series", async () => {
  const odd = reply(200, { success: true, data: {} });
  await assert.rejects(
    marketMood("AAPL", { apiKey: "k", fetch: fakeFetch({ mentions: odd }) }),
    /unexpected response/
  );
});

test("checks the key, ticker and asset class before calling", async () => {
  const fetch = () => assert.fail("no request expected");
  await assert.rejects(marketMood("AAPL", { fetch }), /ASSETFEED_API_KEY/);
  await assert.rejects(marketMood("", { apiKey: "k", fetch }), /ticker/);
  await assert.rejects(marketMood("AAPL", { assetClass: "bond", apiKey: "k", fetch }), /class/);
});

test("command line explains a missing key and exits 1", () => {
  const env = { ...process.env };
  delete env.ASSETFEED_API_KEY;
  const run = spawnSync(process.execPath, [path.join(__dirname, "market-mood.js"), "AAPL"], {
    env,
    encoding: "utf8",
  });
  assert.strictEqual(run.status, 1);
  assert.match(run.stderr, /ASSETFEED_API_KEY/);
});
