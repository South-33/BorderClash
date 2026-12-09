import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTimelineTimes } from "../research/lib/timeline-time-check.mjs";
import { checkReferenceCoverage } from "../research/lib/reference-check.mjs";
import { checkTimelineChronology } from "../research/lib/chronology-check.mjs";
import { matchSourceInspection } from "../research/lib/source-inspection.mjs";
import {
  checkHumanitarianSummaryRisk,
  extractMeaningfulNumericClaims,
} from "../research/lib/humanitarian-check.mjs";
import {
  checkTimelineTimeProvenance,
  checkTimelineTimeSupport,
  evidenceStatesExactTime,
} from "../research/lib/time-provenance-check.mjs";
import { probeEvidenceUrl, summarizeEvidenceProbe } from "../research/lib/evidence-probe.mjs";

test("timeline check separates exact, date-only, invalid, and suspiciously repeated times", () => {
  const events = [
    ...Array.from({ length: 12 }, (_, index) => ({ id: `ten-${index}`, timeOfDay: "10:00" })),
    { id: "other", timeOfDay: "14:35" },
    { id: "date-only" },
    { id: "bad", timeOfDay: "25:99" },
  ];
  const audit = summarizeTimelineTimes(events);
  assert.equal(audit.timezone, "UTC+07:00");
  assert.equal(audit.totalEvents, 15);
  assert.equal(audit.exactTimeEvents, 13);
  assert.equal(audit.dateOnlyEvents, 1);
  assert.equal(audit.invalidTimeEvents, 1);
  assert.equal(audit.commonTimes[0].timeOfDay, "10:00");
  assert.equal(audit.commonTimes[0].count, 12);
  assert.deepEqual(audit.dateOnlyIds, ["date-only"]);
  assert.deepEqual(audit.invalid, [{ id: "bad", timeOfDay: "25:99" }]);
});

test("reference check reports missing current URLs without weakening ID checks", () => {
  const report = checkReferenceCoverage({
    articles: [
      { id: "article-1", sourceUrl: "https://example.com/a/" },
      { id: "article-2", sourceUrl: "https://example.com/b" },
    ],
    timeline: [
      { id: "event-ok", evidenceIds: ["article-1"] },
      { id: "event-missing", evidenceIds: ["missing-article"] },
      { id: "timeline-current-evidence", evidenceIds: ["article-2"] },
    ],
    current: {
      thailand: { assessment: { evidenceIds: ["timeline-current-evidence"] } },
      cambodia: { assessment: { evidenceIds: ["missing-current"] } },
      impact: {
        displaced: { sourceUrl: "https://example.com/a" },
        deaths: { sourceUrl: "https://example.com/not-in-registry" },
      },
    },
  });

  assert.deepEqual(report.missingTimelineEvidenceIds, [
    { eventId: "event-missing", evidenceId: "missing-article" },
  ]);
  assert.deepEqual(report.missingCurrentEvidenceIds, [
    { record: "cambodia", path: "current/cambodia.assessment.evidenceIds", evidenceId: "missing-current" },
  ]);
  assert.equal(report.currentSourceUrls.length, 2);
  assert.deepEqual(report.missingCurrentSourceUrls.map(({ sourceUrl }) => sourceUrl), [
    "https://example.com/not-in-registry",
  ]);
  assert.equal(report.ok, false);
});

test("reference check accepts normalized current URLs and complete evidence IDs", () => {
  const report = checkReferenceCoverage({
    articles: [{ id: "article-1", sourceUrl: "https://example.com/a/" }],
    timeline: [{ id: "event-1", evidenceIds: ["article-1"] }],
    current: {
      impact: { displaced: { sourceUrl: "https://example.com/a" } },
      summary: { keyUpdates: [{ evidenceIds: ["article-1"] }] },
    },
  });

  assert.deepEqual(report.missingTimelineEvidenceIds, []);
  assert.deepEqual(report.missingCurrentEvidenceIds, []);
  assert.deepEqual(report.missingCurrentSourceUrls, []);
  assert.equal(report.ok, true);
});

test("chronology check flags an event copied from a one-year retrospective publication date", () => {
  const result = checkTimelineChronology([
    { id: "event-retrospective", date: "2026-05-28", evidenceIds: ["article-retrospective"] },
  ], [
    {
      id: "article-retrospective",
      publishedAt: Date.parse("2026-05-28T00:00:00Z"),
      title: "May 28 border skirmish has grown into a regional flashpoint",
      summary: "This article reflects on the one-year anniversary of the May 28 border clash.",
    },
  ]);

  assert.equal(result.candidateCount, 1);
  assert.equal(result.candidates[0].eventId, "event-retrospective");
  assert.equal(result.candidates[0].reason, "event-date-matches-retrospective-evidence-publication");
});

test("chronology check does not flag ordinary same-day reporting", () => {
  const result = checkTimelineChronology([
    { id: "event-current", date: "2026-05-28", evidenceIds: ["article-current"] },
  ], [
    {
      id: "article-current",
      publishedAt: Date.parse("2026-05-28T10:00:00Z"),
      title: "Border commanders meet after morning clash",
      summary: "Commanders met after a clash earlier the same day.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("chronology check ignores generic prior-year and prospective duration wording", () => {
  const result = checkTimelineChronology([
    { id: "event-context", date: "2026-01-09", evidenceIds: ["article-context", "article-duration"] },
  ], [
    {
      id: "article-context",
      publishedAt: Date.parse("2026-01-09T10:00:00Z"),
      title: "Leaders revisit talks after tensions last year",
      summary: "The meeting took place today after disputes last year.",
    },
    {
      id: "article-duration",
      publishedAt: Date.parse("2026-01-09T11:00:00Z"),
      title: "Defense minister orders troops to hold border for one year",
      summary: "The deployment begins today and may last one year.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("chronology check reports missing evidence ids without inventing candidates", () => {
  const result = checkTimelineChronology([
    { id: "event-broken", date: "2026-05-28", evidenceIds: ["missing"] },
  ], []);

  assert.equal(result.candidateCount, 0);
  assert.deepEqual(result.missingEvidence, [{ eventId: "event-broken", evidenceIds: ["missing"] }]);
});

function registry(articles = []) {
  const byUrl = new Map();
  const byPublisherIdentity = new Map();
  for (const article of articles) {
    byUrl.set(article.sourceUrl, article);
  }
  return { byUrl, byPublisherIdentity };
}

test("source inspection identifies an existing canonical URL without mutating", () => {
  const article = { id: "a1", sourceUrl: "https://example.com/report", title: "Report" };
  const value = matchSourceInspection(
    article.sourceUrl,
    { finalUrl: article.sourceUrl, canonicalUrl: article.sourceUrl, usable: true },
    registry([article]),
  );
  assert.equal(value.outcome, "existing");
  assert.equal(value.readOnly, true);
  assert.equal(value.matches[0].id, "a1");
  assert.match(value.nextAction, /record a1 --captured/u);
});

test("source inspection leaves a new URL as a model retention decision", () => {
  const value = matchSourceInspection(
    "https://example.com/new",
    { finalUrl: "https://example.com/new", usable: true },
    registry(),
  );
  assert.equal(value.outcome, "new");
  assert.equal(value.matches.length, 0);
  assert.ok(value.remainingJudgment.includes("credibility"));
  assert.match(value.nextAction, /source add/u);
});

test("humanitarian check flags dense single-source numeric claims absent from the stored evidence summary", () => {
  const result = checkHumanitarianSummaryRisk([
    {
      id: "event-risk",
      category: "humanitarian",
      date: "2025-12-18",
      title: "Day 12: Fatalities Reach 60; Displacement Hits 700k",
      description: "Thai displacement reached 270,000 while Cambodian displacement exceeded 430,000.",
      evidenceIds: ["article-one"],
    },
  ], [
    {
      id: "article-one",
      title: "Ministry update",
      summary: "The ministry reported 18 civilian deaths, 78 injuries and almost 500,000 people displaced.",
    },
  ]);

  assert.equal(result.candidateCount, 1);
  assert.deepEqual(result.candidates[0].unrepresentedValues, [60, 700000, 270000, 430000]);
  assert.match(result.candidates[0].reviewNote, /open the source or preserved capture/u);
});

test("humanitarian check does not flag claims represented in the stored evidence summary", () => {
  const result = checkHumanitarianSummaryRisk([
    {
      id: "event-covered",
      category: "humanitarian",
      title: "60 fatalities; 270,000 Thai and 430,000 Cambodian residents displaced",
      description: "Combined displacement reached 700k.",
      evidenceIds: ["article-covered"],
    },
  ], [
    {
      id: "article-covered",
      summary: "The report states 60 fatalities, 270,000 Thai and 430,000 Cambodian residents displaced, 700k combined.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("humanitarian check stays conservative for multi-source events", () => {
  const result = checkHumanitarianSummaryRisk([
    {
      id: "event-multi",
      category: "humanitarian",
      title: "60 fatalities and 700k displaced",
      description: "270,000 Thai and 430,000 Cambodian residents were displaced.",
      evidenceIds: ["article-a", "article-b"],
    },
  ], [
    { id: "article-a", summary: "One source covers casualties." },
    { id: "article-b", summary: "Another source covers displacement." },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("numeric extraction normalizes k suffixes but ignores years and small incidental numbers", () => {
  assert.deepEqual(
    extractMeaningfulNumericClaims("Day 12 in 2025: 60 deaths, 270,000 displaced and 430k elsewhere"),
    [60, 270000, 430000],
  );
});

test("humanitarian check reports missing evidence without creating a candidate", () => {
  const result = checkHumanitarianSummaryRisk([
    {
      id: "event-missing",
      category: "humanitarian",
      title: "60 fatalities and 700k displaced",
      description: "270,000 Thai and 430,000 Cambodian residents were displaced.",
      evidenceIds: ["missing"],
    },
  ], []);

  assert.equal(result.candidateCount, 0);
  assert.deepEqual(result.missingEvidence, [{ eventId: "event-missing", evidenceIds: ["missing"] }]);
});

test("time provenance check flags a same-day article publication time with no textual time support", () => {
  const result = checkTimelineTimeProvenance([
    { id: "event-1", date: "2026-06-19", timeOfDay: "10:00", importance: 95, evidenceIds: ["article-1"] },
  ], [
    {
      id: "article-1",
      publishedAt: Date.parse("2026-06-19T03:00:00Z"),
      sourceUrl: "https://example.com/article-1",
      title: "Thailand responds to maritime arbitration",
      summary: "The government confirmed its participation on Friday.",
    },
  ]);

  assert.equal(result.candidateCount, 1);
  assert.equal(result.candidates[0].eventId, "event-1");
  assert.equal(result.candidates[0].reason, "event-time-matches-evidence-publication-time-without-textual-time-support");
  assert.deepEqual(result.candidates[0].matches.map(({ evidenceId }) => evidenceId), ["article-1"]);
  assert.equal(result.candidates[0].matches[0].evidenceSourceUrl, "https://example.com/article-1");
});

test("time support check triages exact times absent from stored cited evidence without auto-correcting", () => {
  const result = checkTimelineTimeSupport([
    { id: "supported", date: "2026-01-01", timeOfDay: "10:00", importance: 50, evidenceIds: ["a"] },
    { id: "high-risk", date: "2026-01-02", timeOfDay: "14:00", importance: 90, evidenceIds: ["b"] },
    { id: "missing", date: "2026-01-03", timeOfDay: "14:00", importance: 70, evidenceIds: ["missing-article"] },
    { id: "date-only", date: "2026-01-04", evidenceIds: ["b"] },
  ], [
    { id: "a", title: "Briefing at 10:00", sourceUrl: "https://example.com/a" },
    { id: "b", source: "Example News", title: "Afternoon border briefing", sourceUrl: "https://example.com/b" },
  ], { limit: 1 });

  assert.equal(result.reviewOnly, true);
  assert.equal(result.exactTimeEventCount, 3);
  assert.equal(result.supportedByStoredTextCount, 1);
  assert.equal(result.withoutStoredTextSupportCount, 2);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.candidateLimit, 1);
  assert.equal(result.truncated, true);
  assert.equal(result.candidates[0].eventId, "high-risk");
  assert.equal(result.candidates[0].reason, "cited-stored-evidence-text-does-not-state-exact-time");
  assert.equal(result.candidates[0].evidence[0].evidenceSourceUrl, "https://example.com/b");
  assert.deepEqual(result.commonUnsupportedTimes, [{ timeOfDay: "14:00", count: 2 }]);
  assert.deepEqual(result.missingEvidence, [{ eventId: "missing", evidenceIds: ["missing-article"] }]);
});

test("time provenance check suppresses publication matches when evidence states the exact time", () => {
  const result = checkTimelineTimeProvenance([
    { id: "event-live", date: "2025-12-17", timeOfDay: "15:40", evidenceIds: ["article-live"] },
  ], [
    {
      id: "article-live",
      publishedAt: Date.parse("2025-12-17T08:40:00Z"),
      title: "Conflict Update 3:40 PM: Drone attack reported",
      summary: "The update was issued at 3:40 p.m.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
  assert.equal(evidenceStatesExactTime({ title: "Update at 10.00am" }, "10:00"), true);
});

test("time provenance check suppresses a publication collision when another cited source states the exact time", () => {
  const result = checkTimelineTimeProvenance([
    { id: "event-briefing", date: "2026-02-18", timeOfDay: "11:00", evidenceIds: ["official", "secondary"] },
  ], [
    {
      id: "official",
      publishedAt: Date.parse("2026-02-18T02:00:00Z"),
      title: "Weekly press briefing on 18 February 2026 at 11:00 hrs.",
    },
    {
      id: "secondary",
      publishedAt: Date.parse("2026-02-18T04:00:00Z"),
      title: "Border situation remains calm",
      summary: "The ministry described recent RBC talks.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("time provenance check ignores time-only coincidences on another publication date", () => {
  const result = checkTimelineTimeProvenance([
    { id: "event-older", date: "2026-05-04", timeOfDay: "14:00", evidenceIds: ["article-next-day"] },
  ], [
    {
      id: "article-next-day",
      publishedAt: Date.parse("2026-05-05T07:00:00Z"),
      title: "Cabinet decision reported",
      summary: "The prime minister discussed the previous day's decision.",
    },
  ]);

  assert.equal(result.candidateCount, 0);
});

test("time provenance check reports missing evidence and ignores date-only events", () => {
  const result = checkTimelineTimeProvenance([
    { id: "event-missing", date: "2026-01-01", timeOfDay: "10:00", evidenceIds: ["missing"] },
    { id: "event-date-only", date: "2026-01-02", evidenceIds: ["missing-date-only"] },
  ], []);

  assert.equal(result.candidateCount, 0);
  assert.deepEqual(result.missingEvidence, [{ eventId: "event-missing", evidenceIds: ["missing"] }]);
});

test("summarizeEvidenceProbe omits raw bodies and reports a bounded preview", () => {
  const result = summarizeEvidenceProbe({
    status: "captured-html",
    requestedUrl: "https://example.com/a",
    finalUrl: "https://example.com/a",
    canonicalUrl: "https://example.com/story",
    contentType: "text/html",
    byteLength: 999,
    text: "  alpha beta gamma  ",
    body: Buffer.from("must not leak"),
    redirectChain: [],
  }, 10);

  assert.equal(result.usable, true);
  assert.equal(result.resolved, false);
  assert.equal(result.textLength, 16);
  assert.equal(result.preview, "alpha beta");
  assert.equal("body" in result, false);
});

test("probeEvidenceUrl reports blocked sources without writing archive state", async () => {
  const result = await probeEvidenceUrl("https://example.com/blocked", {
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response("blocked", { status: 403 }),
  });

  assert.equal(result.usable, false);
  assert.equal(result.resolved, false);
  assert.equal(result.status, "access-blocked");
  assert.equal(result.httpStatus, 403);
  assert.equal(result.preview, "");
});

test("probe summary preserves a resolved publisher URL when the body is blocked", () => {
  const result = summarizeEvidenceProbe({
    status: "access-blocked",
    requestedUrl: "https://search.example/grounding/abc",
    finalUrl: "https://publisher.example/story/123",
    httpStatus: 403,
    redirectChain: [{
      from: "https://search.example/grounding/abc",
      to: "https://publisher.example/story/123",
      status: 302,
    }],
  });

  assert.equal(result.usable, false);
  assert.equal(result.resolved, true);
  assert.equal(result.finalUrl, "https://publisher.example/story/123");
});

test("probeEvidenceUrl returns readable HTML metadata and preview", async () => {
  const html = `<html><head><title>Example</title><meta property="article:published_time" content="2026-10-31T15:32:59+07:00"></head><body><article><h1>Useful evidence</h1><p>${"Evidence sentence. ".repeat(20)}</p></article></body></html>`;
  const result = await probeEvidenceUrl("https://example.com/story", {
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
    previewChars: 60,
  });

  assert.equal(result.usable, true);
  assert.equal(result.status, "captured-html");
  assert.equal(result.contentType, "text/html");
  assert.deepEqual(result.publishedAtHint, {
    raw: "2026-10-31T15:32:59+07:00",
    source: "meta:article:published_time",
    date: "2026-10-31",
    precision: "datetime",
    publishedAt: Date.parse("2026-10-31T15:32:59+07:00"),
  });
  assert.ok(result.textLength >= 120);
  assert.ok(result.preview.length <= 60);
  assert.match(result.preview, /Useful evidence/u);
});
