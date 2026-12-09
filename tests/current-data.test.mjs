import assert from "node:assert/strict";
import test from "node:test";
import {
  CURRENT_CENTER_COPY_BUDGET,
  CURRENT_SIDE_COPY_BUDGET,
  currentCenterCopyBudgetIssues,
  currentCenterCopyUsage,
  currentSideCopyBudgetIssues,
  currentSideCopyUsage,
  graphemeCount,
} from "../research/lib/current-copy-budget.mjs";
import { currentSummaryPublic, keyUpdateRecords, metricDisplay } from "../research/lib/current-shape.mjs";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function update(text, textTh = "ข่าวสั้น", textKh = "ព័ត៌មានខ្លី") {
  return { text, textTh, textKh, evidenceIds: ["fixture"] };
}

test("center copy budget measures grapheme clusters across all three languages", () => {
  assert.equal(graphemeCount("กำ", "th"), 1);
  assert.equal(graphemeCount("កំ", "km"), 1);

  const summary = {
    summary: "Calm border.",
    summaryTh: "ชายแดนสงบ",
    summaryKh: "ព្រំដែនស្ងប់ស្ងាត់",
    keyUpdates: [update("Talks continue.")],
  };
  const usage = currentCenterCopyUsage(summary);
  assert.equal(usage.keyUpdates, 1);
  assert.ok(usage.languages.en.totalGraphemes > 0);
  assert.ok(usage.languages.th.totalGraphemes > 0);
  assert.ok(usage.languages.kh.totalGraphemes > 0);
  assert.deepEqual(currentCenterCopyBudgetIssues(summary), []);
});

test("center copy budget rejects an oversized summary, individual update, total, or fifth update", () => {
  const summary = {
    summary: "x".repeat(CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.en + 1),
    summaryTh: "ก".repeat(CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.th + 1),
    summaryKh: "ក".repeat(CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.kh + 1),
    keyUpdates: [
      update("a".repeat(CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en + 1)),
      update("b".repeat(CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en)),
      update("c".repeat(CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en)),
      update("d".repeat(CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en)),
      update("e".repeat(CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en)),
    ],
  };
  const issues = currentCenterCopyBudgetIssues(summary);
  assert.ok(issues.some((issue) => /keyUpdates 5 exceeds 4/u.test(issue)));
  assert.ok(issues.some((issue) => new RegExp(`en summary .* exceeds ${CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.en}`, "u").test(issue)));
  assert.ok(issues.some((issue) => new RegExp(`en keyUpdate\\[0\\].* exceeds ${CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en}`, "u").test(issue)));
  assert.ok(issues.some((issue) => new RegExp(`en total .* exceeds ${CURRENT_CENTER_COPY_BUDGET.totalGraphemes.en}`, "u").test(issue)));
});

test("side copy budget measures and rejects oversized country summaries and activity details", () => {
  const okSide = {
    summary: "Direct bilateral talks remain the priority.",
    summaryTh: "ไทยย้ำว่าการเจรจาทวิภาคีโดยตรงควรเป็นลำดับแรก",
    summaryKh: "ថៃបញ្ជាក់ថាការចរចាទ្វេភាគីដោយផ្ទាល់គួរតែជាអាទិភាព",
    activityDetails: "Units continue monitoring a calm border.",
    activityDetailsTh: "หน่วยทหารยังคงเฝ้าติดตามแนวชายแดนที่สงบ",
    activityDetailsKh: "កងកម្លាំងបន្តតាមដានព្រំដែនដែលស្ងប់ស្ងាត់",
  };
  const usage = currentSideCopyUsage(okSide);
  assert.ok(usage.languages.en.summaryGraphemes > 0);
  assert.deepEqual(currentSideCopyBudgetIssues(okSide), []);

  const oversized = {
    summary: "x".repeat(CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.en + 1),
    summaryTh: "ก".repeat(CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.th + 1),
    summaryKh: "ក".repeat(CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.kh + 1),
    activityDetails: "y".repeat(CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.en + 1),
    activityDetailsTh: "ข".repeat(CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.th + 1),
    activityDetailsKh: "ខ".repeat(CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.kh + 1),
  };
  const issues = currentSideCopyBudgetIssues(oversized);
  assert.equal(issues.length, 6);
  assert.ok(issues.some((issue) => new RegExp(`en summary .* exceeds ${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.en}`, "u").test(issue)));
  assert.ok(issues.some((issue) => new RegExp(`kh activityDetails .* exceeds ${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.kh}`, "u").test(issue)));
});

const legacy = {
  updatedAt: 1,
  summary: "Border talks continue.",
  summaryTh: "การเจรจาชายแดนยังดำเนินต่อไป",
  summaryKh: "ការចរចាព្រំដែននៅតែបន្ត",
  keyUpdates: ["Talks resumed on 13 November 2026."],
  keyUpdatesTh: ["การเจรจากลับมาเริ่มอีกครั้งเมื่อ 13 พฤศจิกายน 2026"],
  keyUpdatesKh: ["ការចរចាបានចាប់ផ្តើមឡើងវិញនៅថ្ងៃទី 13 ខែវិច្ឆិកា ឆ្នាំ 2026"],
};

const structured = {
  updatedAt: legacy.updatedAt,
  summary: legacy.summary,
  summaryTh: legacy.summaryTh,
  summaryKh: legacy.summaryKh,
  summaryEvidenceIds: ["article-summary"],
  keyUpdates: [{
    text: legacy.keyUpdates[0],
    textTh: legacy.keyUpdatesTh[0],
    textKh: legacy.keyUpdatesKh[0],
    evidenceIds: ["article-update", "timeline-update"],
  }],
};

test("structured key updates export the exact existing UI contract", () => {
  assert.deepEqual(currentSummaryPublic(structured), currentSummaryPublic(legacy));
});

test("structured key updates keep translations and evidence together internally", () => {
  const [record] = keyUpdateRecords(structured);
  assert.equal(record.legacy, false);
  assert.deepEqual(record.evidenceIds, ["article-update", "timeline-update"]);
  assert.equal(record.textTh, legacy.keyUpdatesTh[0]);
  assert.equal(record.textKh, legacy.keyUpdatesKh[0]);
});

test("legacy parallel key-update arrays remain readable until audited migration", () => {
  const [record] = keyUpdateRecords(legacy);
  assert.equal(record.legacy, true);
  assert.equal(record.evidenceIds, null);
});

test("mixed string/object key updates are rejected instead of exported ambiguously", () => {
  assert.throws(
    () => keyUpdateRecords({ ...legacy, keyUpdates: [legacy.keyUpdates[0], structured.keyUpdates[0]] }),
    /all strings or all structured records/u,
  );
});

const repoRoot = resolve(".");
const validator = join(repoRoot, "research", "validate.mjs");
const generator = join(repoRoot, "scripts", "generate-public.mjs");

function runNode(script, cwd) {
  return spawnSync(process.execPath, [script], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function writeJson(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

test("evidence-linked current records validate while exporting the exact legacy UI fields", async () => {
  const root = await mkdtemp(join(tmpdir(), "borderclash-current-shape-"));
  try {
    await cp(join(repoRoot, "data"), join(root, "data"), { recursive: true });
    const newsFile = (await readdir(join(root, "data", "news"))).filter((name) => name.endsWith(".jsonl")).sort()[0];
    const firstArticle = JSON.parse(
      (await readFile(join(root, "data", "news", newsFile), "utf8")).split(/\r?\n/u).find(Boolean),
    );
    const evidenceId = firstArticle.id;

    const summaryPath = join(root, "data", "current", "summary.json");
    const summary = JSON.parse(await readFile(summaryPath, "utf8"));
    const normalizedUpdates = keyUpdateRecords(summary);
    const expectedUpdates = normalizedUpdates.map(({ text }) => text);
    const expectedTh = normalizedUpdates.map(({ textTh }) => textTh);
    const expectedKh = normalizedUpdates.map(({ textKh }) => textKh);
    summary.summaryEvidenceIds = [evidenceId];
    summary.keyUpdates = normalizedUpdates.map(({ text, textTh, textKh }) => ({
      text,
      textTh,
      textKh,
      evidenceIds: [evidenceId],
    }));
    delete summary.keyUpdatesTh;
    delete summary.keyUpdatesKh;
    await writeJson(summaryPath, summary);

    for (const name of ["thailand", "cambodia"]) {
      const path = join(root, "data", "current", name + ".json");
      const perspective = JSON.parse(await readFile(path, "utf8"));
      perspective.summaryEvidenceIds = [evidenceId];
      perspective.activityEvidenceIds = [evidenceId];
      await writeJson(path, perspective);
    }

    const impactPath = join(root, "data", "current", "impact.json");
    const impact = JSON.parse(await readFile(impactPath, "utf8"));
    for (const metric of Object.values({ displaced: impact.displaced, deaths: impact.deaths })) {
      metric.evidenceIds = [evidenceId];
      metric.scope = "Fixture population scope retained internally for evidence review";
    }
    await writeJson(impactPath, impact);

    impact.displaced.sourceUrl = firstArticle.sourceUrl;
    await writeJson(impactPath, impact);
    const validated = runNode(validator, root);
    assert.equal(validated.status, 0, validated.stderr || validated.stdout);

    impact.displaced.sourceUrl = "https://example.invalid/not-canonical";
    await writeJson(impactPath, impact);
    const badSourceUrl = runNode(validator, root);
    assert.notEqual(badSourceUrl.status, 0);
    assert.match(badSourceUrl.stderr + badSourceUrl.stdout, /must match a canonical article URL/u);
    impact.displaced.sourceUrl = firstArticle.sourceUrl;
    await writeJson(impactPath, impact);

    const generated = runNode(generator, root);
    assert.equal(generated.status, 0, generated.stderr || generated.stdout);

    const dashboard = JSON.parse(await readFile(join(root, "public", "data", "dashboard.json"), "utf8"));
    assert.deepEqual(dashboard.summary.keyUpdates, expectedUpdates);
    assert.deepEqual(dashboard.summary.keyUpdatesTh, expectedTh);
    assert.deepEqual(dashboard.summary.keyUpdatesKh, expectedKh);
    assert.equal(Object.hasOwn(dashboard.summary, "summaryEvidenceIds"), false);
    assert.equal(JSON.stringify(dashboard).includes("activityEvidenceIds"), false);

    summary.summary = "Talks are set for 2026-11-24.";
    summary.summaryTh = "การเจรจากำหนดไว้วันที่ 24 พฤศจิกายน 2026";
    summary.summaryKh = "កិច្ចពិភាក្សាត្រូវបានកំណត់សម្រាប់ថ្ងៃទី 24 ខែវិច្ឆិកា ឆ្នាំ 2026";
    await writeJson(summaryPath, summary);
    const warned = runNode(validator, root);
    assert.equal(warned.status, 0, warned.stderr || warned.stdout);
    assert.match(warned.stdout, /possible-lost-number-11/u);

    summary.keyUpdates[0].evidenceIds = ["missing-evidence-id"];
    await writeJson(summaryPath, summary);
    const rejected = runNode(validator, root);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr + rejected.stdout, /unknown evidence id/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("metricDisplay property: preserves trailing-plus for qualified metrics across arbitrary totals", () => {
  assert.equal(metricDisplay(null), "—");
  assert.equal(metricDisplay({ value: null, qualifier: "MORE_THAN" }), "—");
  for (const value of [0, 1, 42, 150, 999, 1000, 20000, 430000, 1234567]) {
    const formatted = value.toLocaleString("en-US");
    assert.equal(metricDisplay({ value, qualifier: "EXACT" }), formatted);
    assert.equal(metricDisplay({ value }), formatted);
    assert.equal(metricDisplay({ value, qualifier: "MORE_THAN" }), `${formatted}+`);
    assert.equal(metricDisplay({ value, qualifier: "AT_LEAST" }), `${formatted}+`);
  }
});
