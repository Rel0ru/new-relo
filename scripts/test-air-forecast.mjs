// /air's AQI forecast card: TCEQ's category forecast for the Houston-Galveston-
// Brazoria area, through AirNow's /aq/forecast/current/ziplatlong/.
//
// What each check guards:
//   - the parser keeps each day's newest issue, takes the day's highest
//     category, names the pollutants forecast at it, keeps a number only when
//     the agency gave one, and drops rows it does not recognise;
//   - the page shows days from today on, in both languages, HTML and Markdown,
//     dated with <time>, marked as live status, and credits the issuing agency
//     with its own forecast page;
//   - third-party strings are escaped and a non-https "discussion" is not linked;
//   - no forecast, or one whose days have all passed, shows no card;
//   - the fetch asks the current forecast service and fails loudly on an error.
//
// Rows are shaped like AirNow's answer (canaried 2026-12-17) with invented
// values. Expected strings are written out by hand.

import { createHarness } from "./lib/harness.mjs";
import { parseAqiForecast, fetchAqiForecast } from "../src/features/air.js";

const failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
  if (!ok) failures.push(name);
};

const TCEQ_PAGE = "https://www.tceq.texas.gov/airquality/monops/forecast_today.html";
const row = (dateIssue, dateValid, parameterName, categoryNumber, extra = {}) => ({
  dateIssue, dateValid, reportingArea: "Houston-Galveston-Brazoria", reportingAreaCode: "tx006", stateCode: "TX",
  parameterName, aqi: -1, forecastAgency: "Texas Commission on Environmental Quality", categoryNumber,
  categoryName: "ignored", actionDay: false, discussion: TCEQ_PAGE, ...extra,
});
const ROWS = [
  row("2026-11-08", "2026-11-09", "OZONE", 1),
  row("2026-11-09", "2026-11-10", "PM2.5", 2),
  row("2026-11-09", "2026-11-10", "OZONE", 1),
  row("2026-11-09", "2026-11-10", "PM10", 1),
  row("2026-11-08", "2026-11-11", "OZONE", 5),
  row("2026-11-09", "2026-11-11", "OZONE", 3, { aqi: 105, actionDay: true }),
  row("2026-11-09", "2026-11-11", "PM2.5", 1),
  row("2026-11-09", "2026-11-12", "OZONE", 1),
  row("2026-11-09", "2026-11-12", "PM2.5", 1),
  row("2026-11-09", "2026-11-12", "PM10", 7),
  row("2026-11-09", "11/13/26", "OZONE", 2),
];

console.log("\nParser:");
const parsed = parseAqiForecast(ROWS);
check("the whole parse", parsed, {
  issued: "2026-11-09",
  agency: "Texas Commission on Environmental Quality",
  area: "Houston-Galveston-Brazoria",
  url: TCEQ_PAGE,
  days: [
    { date: "2026-11-09", issued: "2026-11-08", category: 1, aqi: null, pollutants: ["ozone"], actionDay: [] },
    { date: "2026-11-10", issued: "2026-11-09", category: 2, aqi: null, pollutants: ["pm25"], actionDay: [] },
    { date: "2026-11-11", issued: "2026-11-09", category: 3, aqi: 105, pollutants: ["ozone"], actionDay: ["ozone"] },
    { date: "2026-11-12", issued: "2026-11-09", category: 1, aqi: null, pollutants: ["ozone", "pm25"], actionDay: [] },
  ],
});
check("nothing usable is null", parseAqiForecast([row("2026-11-09", "2026-11-10", "OZONE", 0)]), null);
check("not an array is null", parseAqiForecast({ WebServiceError: [] }), null);
check("a non-https discussion is not kept", parseAqiForecast([row("2026-11-09", "2026-11-10", "OZONE", 1, { discussion: "javascript:alert(1)" })]).url, null);

const page = async (h, path, md = false) => {
  const r = await h.get(path, { headers: { accept: md ? "text/markdown" : "text/html" } });
  return { status: r.status, text: await r.text() };
};
const withForecast = (forecast) => createHarness({ mutate: (v) => { v.weather.aqi.forecast = forecast; } });

console.log("\nPage, today is Tuesday, Nov 10, 2026 in Crosby:");
{
  const h = await withForecast(parsed);
  const en = await page(h, "/air"), es = await page(h, "/es/air"), md = await page(h, "/air", true), esMd = await page(h, "/es/air", true);
  check("/air 200", en.status, 200);
  check("/air: the card is marked as live status", en.text.includes('<section class="fcast" data-nosnippet>'), true);
  check("/air: heading", en.text.includes('<h2 class="nearby-head">Air quality forecast</h2>'), true);
  check("/air: yesterday is not shown", en.text.includes('datetime="2026-11-09">Monday, Nov 9</time></h3>'), false);
  check("/air: today, Moderate for PM2.5", en.text.includes('<article class="pgroup a-mod">\n        <h3><time datetime="2026-11-10">Tuesday, Nov 10</time></h3>\n        <p class="fcat">Moderate</p>\n        <p class="pcount">PM2.5</p>\n      </article>'), true);
  check("/air: tomorrow, its number and the Action Day", en.text.includes('<article class="pgroup a-usg">\n        <h3><time datetime="2026-11-11">Wednesday, Nov 11</time></h3>\n        <p class="fcat">Unhealthy for Sensitive Groups <span class="dom">AQI 105</span></p>\n        <p class="pcount">ozone</p>\n        <p class="pcount fact">Ozone Action Day</p>\n      </article>'), true);
  check("/air: a Good day names no pollutant", en.text.includes('<article class="pgroup a-good">\n        <h3><time datetime="2026-11-12">Thursday, Nov 12</time></h3>\n        <p class="fcat">Good</p>\n      </article>'), true);
  check("/air: issued by TCEQ, with its page", en.text.includes(`<p class="stamp">TCEQ's forecast for the Houston-Galveston-Brazoria area, issued <time datetime="2026-11-09">Monday, Nov 9, 2026</time>, through EPA's AirNow. <a href="${TCEQ_PAGE}">TCEQ's forecast page</a></p>`), true);
  check("/es/air: Spanish card", es.text.includes('<h3><time datetime="2026-11-10">martes 10 de nov</time></h3>\n        <p class="fcat">Moderada</p>'), true);
  check("/es/air: Spanish Action Day", es.text.includes('<p class="pcount fact">Día de Acción por Ozono</p>'), true);
  check("/es/air: Spanish credit", es.text.includes(`<p class="stamp">Pronóstico de la TCEQ para el área de Houston-Galveston-Brazoria, emitido el <time datetime="2026-11-09">lunes, 9 de nov de 2026</time>, a través de AirNow de la EPA. <a href="${TCEQ_PAGE}">Página de pronóstico de la TCEQ</a></p>`), true);
  const mdBlock = md.text.slice(md.text.indexOf("## Air quality forecast"), md.text.indexOf("## Air quality forecast") + 600).split("\n\n").slice(0, 3).join("\n\n");
  check("/air Markdown: the block", mdBlock, [
    "## Air quality forecast",
    "- Tuesday, Nov 10: Moderate, PM2.5\n- Wednesday, Nov 11: Unhealthy for Sensitive Groups (AQI 105), ozone. Ozone Action Day\n- Thursday, Nov 12: Good",
    `TCEQ's forecast for the Houston-Galveston-Brazoria area, issued Monday, Nov 9, 2026, through EPA's AirNow. TCEQ's forecast page: ${TCEQ_PAGE}`,
  ].join("\n\n"));
  check("/es/air Markdown: a day in Spanish", esMd.text.includes("- miércoles 11 de nov: Insalubre para grupos sensibles (AQI 105), ozono. Día de Acción por Ozono"), true);
}

console.log("\nA category-only forecast says so:");
{
  const f = parseAqiForecast(ROWS.filter((r) => r.aqi === -1 && r.dateValid !== "2026-11-11"));
  const h = await withForecast(f);
  const en = await page(h, "/air");
  check("/air: the category note", en.text.includes("through EPA's AirNow. It forecasts the category, not a number. <a "), true);
}

console.log("\nEscaping:");
{
  const f = parseAqiForecast([row("2026-11-09", "2026-11-10", "OZONE", 1, { forecastAgency: "<b>Agency</b>", reportingArea: "A & B" })]);
  const h = await withForecast(f);
  const en = await page(h, "/air");
  check("/air: agency and area escaped", en.text.includes("&lt;b&gt;Agency&lt;/b&gt;'s forecast for the A &amp; B area"), true);
  check("/air: no raw tag", en.text.includes("<b>Agency</b>"), false);
}

console.log("\nNo card:");
{
  const none = await page(await withForecast(undefined), "/air");
  check("/air: no forecast, no card", none.text.includes('class="fcast"'), false);
  check("/air: still 200", none.status, 200);
  const past = await page(await withForecast(parseAqiForecast([row("2026-11-08", "2026-11-09", "OZONE", 2)])), "/air");
  check("/air: every day past, no card", past.text.includes('class="fcast"'), false);
}

console.log("\nFetch:");
{
  const real = globalThis.fetch;
  let asked = null;
  globalThis.fetch = async (u) => { asked = new URL(u); return new Response(JSON.stringify(ROWS), { status: 200 }); };
  const f = await fetchAqiForecast({ AIRNOW_API_KEY: "k" });
  check("asks AirNow's host", asked.hostname, "www.airnowapi.org");
  check("asks the current forecast service", asked.pathname, "/aq/forecast/current/ziplatlong/");
  check("returns the parse", f.days.length, 4);
  globalThis.fetch = async () => new Response("nope", { status: 503 });
  let err = null;
  try { await fetchAqiForecast({ AIRNOW_API_KEY: "k" }); } catch (e) { err = e.message; }
  check("an HTTP error throws", err, "AirNow forecast request failed: 503");
  check("no key, no request", await fetchAqiForecast({}), null);
  globalThis.fetch = real;
}

if (failures.length) {
  console.error(`\n${failures.length} air forecast check(s) failed`);
  process.exit(1);
}
console.log("\nall air forecast checks passed");
