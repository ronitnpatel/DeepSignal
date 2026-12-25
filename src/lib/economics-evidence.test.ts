import { load } from "cheerio";
import { afterEach, expect, it, vi } from "vitest";
import { blsReleaseDates, blsReleaseExcerpt, economicsTarget, fomcMeetings, officialEconomicsEvidence } from "./economics-evidence";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const schedule = `
<div id="bodytext"><table class="release-list">
  <tr><th>Reference Month</th><th>Release Date</th><th>Release Time</th></tr>
  <tr><td>November 2026</td><td>Dec. 10, 2026</td><td>08:30 AM</td></tr>
  <tr><td>December 2026</td><td>Jan. 13, 2027</td><td>08:30 AM</td></tr>
  <tr><td>June 2027</td><td>Jul. 14, 2027</td><td>08:30 AM</td></tr>
</table></div>`;
const november = `
<div id="bodytext"><pre>
Transmission is embargoed until
8:30 a.m. (ET) Thursday, December 10, 2026
CONSUMER PRICE INDEX - NOVEMBER 2026

The all items index increased 3.7 percent before seasonal adjustment.

The index for all items less food and energy increased 2.9 percent over 12 months.
</pre></div>`;

it("matches the reference month rather than the BLS publication month and keeps the prior release separate", async () => {
  const requested: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requested.push(url);
    return new Response(url.includes("/schedule/") ? schedule : november, { headers: { "Content-Type": "text/html" } });
  }));
  const target = economicsTarget("Will December 2026 Core CPI YoY be 2.8%?", "The Bureau of Labor Statistics series is used.")!;
  const report = await officialEconomicsEvidence(target, new Date("2026-12-23T20:00:00Z"));
  expect(report.sources.map(source => [source.kind, source.publishedAt])).toEqual([
    ["official economic calendar", null], ["official economic release", "2026-12-10T13:30:00.000Z"],
  ]);
  expect(report.sources[0].excerpt).toContain("Jan. 13, 2027");
  expect(report.sources[1].excerpt).toContain("November 2026");
  expect(requested[1]).toBe("https://www.bls.gov/news.release/archives/cpi_12102026.htm");
  expect(blsReleaseDates(load(schedule))[2].timestamp).toBe("2027-07-14T12:30:00.000Z");
});

it("rejects a BLS report with the wrong reference month or a future release time", () => {
  const [prior, target] = blsReleaseDates(load(schedule));
  const now = new Date("2026-12-23T20:00:00Z");
  expect(blsReleaseExcerpt(load(november), "cpi", target.period, prior.timestamp, now)).toBeNull();
  expect(blsReleaseExcerpt(load(november), "cpi", prior.period, prior.timestamp, new Date("2026-12-10T13:29:00Z"))).toBeNull();
});

it("takes an FOMC decision from the statement link for the correct meeting date and does not infer a future statement", () => {
  const $ = load(`
    <div id="article">
      <div class="panel"><div class="panel-heading">2026 FOMC Meetings</div>
        <div class="fomc-meeting"><div class="fomc-meeting__month">December</div><div class="fomc-meeting__date">8-9</div>
          <a href="/newsevents/pressreleases/monetary20261209a.htm">HTML</a>
          <a href="/newsevents/pressreleases/monetary20261209a1.htm">Implementation Note</a>
        </div></div>
      <div class="panel"><div class="panel-heading">2027 FOMC Meetings</div>
        <div class="fomc-meeting"><div class="fomc-meeting__month">January</div><div class="fomc-meeting__date">26-27</div></div>
      </div>
    </div>`);
  const [previous, future] = fomcMeetings($);
  expect(previous.statement).toBe("https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm");
  expect(future).toMatchObject({ endDate: "2027-01-27", statement: null });
  expect(economicsTarget("Will UK inflation be 4%?", "The Office for National Statistics is the resolution source.")).toBeNull();
});

it("uses timestamped official BLS documents from the hosted cache when direct BLS access is unavailable", async () => {
  vi.stubEnv("MARKET_DASHBOARD_URL", "https://dashboard.example");
  vi.stubEnv("MARKET_DASHBOARD_PUBLISHABLE_KEY", "publishable-test");
  const retrievedAt = "2026-12-23T18:00:00Z";
  const fetcher = vi.fn(async (url: URL) => {
    expect(url.hostname).toBe("dashboard.example");
    return Response.json([{ sources: {
      "cpi-calendar": { html: schedule, retrievedAt },
      "cpi-release": { html: november, retrievedAt },
    } }]);
  });
  vi.stubGlobal("fetch", fetcher);
  const target = economicsTarget("Will December 2026 CPI be 2.8%?", "The source is the Bureau of Labor Statistics.")!;
  const report = await officialEconomicsEvidence(target, new Date("2026-12-23T20:00:00Z"));
  expect(report.sources).toHaveLength(2);
  expect(report.sources.every(source => source.retrievedAt === retrievedAt)).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
});
