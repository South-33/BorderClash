import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { articleCountByEnvironment, isValidProvenanceId, normalizeArticleUrl, publisherArticleIdentity } from "../research/lib/articles.mjs";
import { isCanonicalDataPath } from "../research/lib/data-paths.mjs";
import { EVIDENCE_ALLOWED_SCORES, EVIDENCE_RUBRIC_VERSION, isEvidenceScore } from "../research/lib/evidence-score.mjs";
import { getLocalizedTextIssue, getLocalizedTextIssueDetails, normalizeLocalizedDigits } from "../research/lib/localization.mjs";
import { selectVisibleNews } from "../research/lib/news.mjs";
import { syncNewsLocalization } from "../research/lib/news-localization.mjs";
import { TIMELINE_IMPORTANCE_ALLOWED, normalizeTimelineImportance } from "../research/lib/timeline-importance.mjs";

test("article identity normalizes harmless URL variation, preserves distinguishing params, and is idempotent", () => {
  const equivalentPairs = [
    ["https://www.akp.gov.kh/post/detail/358619", "https://akp.gov.kh/post/detail/358619/"],
    ["https://example.org/story?utm_source=feed&fbclid=tracking", "http://www.example.org/story"],
    ["https://www.mfa.go.th/en/content/weekly-pb-summary-12012026-en?page=x&menu=y", "https://mfa.go.th/en/content/weekly-pb-summary-12012026-en"],
    ["https://www.channelnewsasia.com/asia/thailand-cuts-fuel-route-5582726", "https://www.channelnewsasia.com/asia/thailand-cuts-laos-fuel-route-5582726"],
    ["https://world.thaipbs.or.th/detail/61082", "https://world.thaipbs.or.th/detail/cambodia-pressure-tactics-hinder-ties-thai-fm-says/61082"],
    ["https://www.kuna.net.kw/ArticleDetails.aspx?id=3273515&Language=en", "https://kuna.net.kw/ArticleDetails.aspx?language=en&id=3273515"],
    ["https://www.bernama.com/en/world/news.php?id=2529735", "https://www.bernama.com/en/news.php/?id=2529735"],
    [" https://example.com/story/ ", "https://example.com/story"],
  ];
  for (const [a, b] of equivalentPairs) {
    const na = normalizeArticleUrl(a);
    assert.equal(na, normalizeArticleUrl(b));
    assert.equal(normalizeArticleUrl(na), na, `idempotent: ${na}`);
  }
  assert.notEqual(normalizeArticleUrl("https://youtube.com/watch?v=first"), normalizeArticleUrl("https://www.youtube.com/watch?v=second"));
  assert.notEqual(normalizeArticleUrl("https://www.thaitv5hd.com/web/content.php?id=60275"), normalizeArticleUrl("https://thaitv5hd.com/web/content.php?id=60284"));
  assert.notEqual(normalizeArticleUrl("https://asean.bernama.com/news.php?id=2503641"), normalizeArticleUrl("https://asean.bernama.com/news.php?id=2505352"));
});

test("publisher identity, provenance IDs, and environment counts preserve canonical semantics", () => {
  assert.equal(publisherArticleIdentity("https://freshnewsasia.com/localnews/412489-2025-12-18-11-52-51"), "freshnewsasia:412489");
  assert.equal(publisherArticleIdentity("https://m.freshnewsasia.com/localnews/412489-2025-12-18-11-52-51"), "freshnewsasia:412489");
  assert.equal(publisherArticleIdentity("https://www.thaipbs.or.th/news/content/359446"), "thaipbs:359446");
  assert.equal(publisherArticleIdentity("https://world.thaipbs.or.th/detail/cambodia-pressure-tactics-hinder-ties-thai-fm-says/61082"), "thaipbsworld:61082");
  assert.equal(publisherArticleIdentity("https://world.thaipbs.or.th/detail/61082"), "thaipbsworld:61082");
  assert.equal(publisherArticleIdentity("https://wire.example.net/copy/412489"), "");

  assert.equal(isValidProvenanceId("wire:reuters:2026-11-13.border"), true);
  assert.equal(isValidProvenanceId("statement:thai-mfa:2026-11-13"), true);
  assert.equal(isValidProvenanceId("Wire:Reuters"), false);
  assert.equal(isValidProvenanceId("ab"), false);
  assert.equal(isValidProvenanceId(123), false);

  assert.deepEqual(articleCountByEnvironment([
    { mediaEnvironment: "thailand-domestic" },
    { mediaEnvironment: "cambodia-domestic" },
    { mediaEnvironment: "international" },
    { mediaEnvironment: "international", status: "archived" },
  ]), { thailand: 1, cambodia: 1, international: 2, total: 4 });
});

test("evidence scores and timeline importance satisfy exact domain and monotonicity properties", () => {
  assert.equal(EVIDENCE_RUBRIC_VERSION, "evidence-v2");
  assert.deepEqual([...EVIDENCE_ALLOWED_SCORES].sort((a, b) => a - b), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  for (let score = -10; score <= 110; score += 1) {
    const expected = score >= 0 && score <= 100 && score % 10 === 0;
    assert.equal(isEvidenceScore(score), expected, `score=${score}`);
  }

  assert.deepEqual([...TIMELINE_IMPORTANCE_ALLOWED].sort((a, b) => a - b), [50, 70, 80, 95]);
  let prev = 0;
  for (let raw = 0; raw <= 100; raw += 1) {
    const mapped = normalizeTimelineImportance(raw);
    assert.ok(TIMELINE_IMPORTANCE_ALLOWED.has(mapped));
    assert.ok(mapped >= prev, `monotonic at ${raw}: ${mapped} < ${prev}`);
    prev = mapped;
  }
  assert.equal(normalizeTimelineImportance(69), 50);
  assert.equal(normalizeTimelineImportance(70), 70);
  assert.equal(normalizeTimelineImportance(75), 70);
  assert.equal(normalizeTimelineImportance(76), 80);
  assert.equal(normalizeTimelineImportance(89), 80);
  assert.equal(normalizeTimelineImportance(90), 95);
});

test("canonical data path guard accepts only documented paths", () => {
  for (const p of ["research-state.json", "current/impact.json", "current/thailand.json", "current/cambodia.json", "current/summary.json", "news/2026-11.jsonl", "timeline/2026-11.jsonl"]) {
    assert.equal(isCanonicalDataPath(p), true, p);
  }
  for (const p of ["migration.json", "_agent-write-probe.json", "notes.txt", "analysis/thailand.json", "current/dashboard.json", "current/state.json", "news/2026-11/other.jsonl", "news/2026-1.jsonl", "news/2026-11/cambodia-domestic.jsonl", "timeline/2026-11/extra.json", "timeline/2026-1.jsonl"]) {
    assert.equal(isCanonicalDataPath(p), false, p);
  }
});

test("localization normalizes all Thai/Khmer numerals idempotently and detects script issues", () => {
  for (let d = 0; d <= 9; d += 1) {
    const thai = String.fromCodePoint(0x0e50 + d);
    const khmer = String.fromCodePoint(0x17e0 + d);
    const khmerAlt = String.fromCodePoint(0x17f0 + d);
    assert.equal(normalizeLocalizedDigits(thai + khmer + khmerAlt), `${d}${d}${d}`);
    assert.equal(normalizeLocalizedDigits(normalizeLocalizedDigits(thai)), String(d));
  }
  assert.equal(normalizeLocalizedDigits("ปี ๒๐๒๖ និង ២០២៦"), "ปี 2026 និង 2026");
  assert.equal(getLocalizedTextIssue("ข่าวไทย ខ្មែរ", "th"), "wrong-script");
  assert.equal(getLocalizedTextIssue("ព័ត៌មាន ไทย", "kh"), "wrong-script");
  assert.equal(getLocalizedTextIssue("Border update 2026", "th"), "no-target-script");
  assert.equal(getLocalizedTextIssue("Border update 2026", "kh"), "no-target-script");
  const details = getLocalizedTextIssueDetails("ព័ត៌មាន อา", "kh");
  assert.equal(details.issue, "wrong-script");
  assert.deepEqual(details.unexpectedCharacters, [
    { text: "อ", codePoint: "U+0E2D", index: 8, script: "Thai" },
    { text: "า", codePoint: "U+0E32", index: 9, script: "Thai" },
  ]);
});

test("visible news selection is newest-first and news localization sync strips titles outside domestic window", async () => {
  const rows = [
    { id: "older-active", status: "active", publishedAt: 100, fetchedAt: 500 },
    { id: "newest-unverified", status: "unverified", publishedAt: 400, fetchedAt: 410 },
    { id: "middle-active", status: "active", publishedAt: 300, fetchedAt: 305 },
    { id: "fallback-active", status: "active", fetchedAt: 200 },
    { id: "archived-newer", status: "archived", publishedAt: 999, fetchedAt: 999 },
  ];
  assert.deepEqual(selectVisibleNews(rows, 3).map((r) => r.id), ["newest-unverified", "middle-active", "fallback-active"]);

  const root = await mkdtemp(join(tmpdir(), "borderclash-news-localization-"));
  try {
    const file = join(root, "news", "2026-01.jsonl");
    await mkdir(join(root, "news"), { recursive: true });
    const all = [
      ...Array.from({ length: 21 }, (_, i) => ({ id: `thai-${i}`, mediaEnvironment: "thailand-domestic", status: "active", publishedAt: i + 1, title: `Thai ${i}`, titleTh: `ไทย ${i}`, titleKh: `ថៃ ${i}` })),
      { id: "cambodia-visible", mediaEnvironment: "cambodia-domestic", status: "active", publishedAt: 100, title: "Cambodia visible", titleTh: "กัมพูชา", titleKh: "កម្ពុជា" },
      { id: "international-never-localized", mediaEnvironment: "international", status: "active", publishedAt: 200, title: "International", titleTh: "นานาชาติ", titleKh: "អន្តរជាតិ" },
    ];
    await writeFile(file, all.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    const result = await syncNewsLocalization(root);
    const byId = new Map((await readFile(file, "utf8")).trim().split(/\r?\n/u).map(JSON.parse).map((r) => [r.id, r]));
    assert.equal(result.localizedCount, 21);
    assert.deepEqual(result.strippedIds, ["international-never-localized", "thai-0"]);
    assert.equal(byId.get("thai-0").titleTh, undefined);
    assert.equal(byId.get("thai-1").titleTh, "ไทย 1");
    assert.equal(byId.get("cambodia-visible").titleKh, "កម្ពុជា");
    assert.equal(byId.get("international-never-localized").titleTh, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
