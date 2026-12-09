import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test, { after, before } from "node:test";
import {
  publishValidatedCycle,
  resumePendingPublication,
  verifyPendingPublication,
} from "../research/automation/publish-candidate.mjs";
import {
  cleanupPublicationTemplate,
  createFixture,
  git,
  initPublicationTemplate,
  pushCodeOnlyCommit,
  startFakePublic,
  writeJson,
} from "./_publication-fixture.mjs";

before(initPublicationTemplate);
after(cleanupPublicationTemplate);

test("publication holds overlapping canonical data changes for review", async () => {
  const second = await createFixture();
  try {
    const upstream = join(second.root, "upstream");
    git(second.root, ["clone", "--quiet", "--branch", "main", second.remote, upstream]);
    const summaryPath = join(upstream, "data", "current", "summary.json");
    const summary = JSON.parse(await readFile(summaryPath, "utf8"));
    summary.summary += " Upstream fixture edit.";
    await writeJson(summaryPath, summary);
    git(upstream, ["add", "data/current/summary.json"]);
    git(upstream, [
      "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid",
      "commit", "--quiet", "-m", "upstream data edit",
    ]);
    git(upstream, ["push", "--quiet", "origin", "HEAD:main"]);

    const runSummaryPath = join(second.runDir, "data", "current", "summary.json");
    const runSummary = JSON.parse(await readFile(runSummaryPath, "utf8"));
    runSummary.summary += " Cycle fixture edit.";
    await writeJson(runSummaryPath, runSummary);
    git(second.runDir, ["add", "data/current/summary.json"]);
    git(second.runDir, [
      "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid",
      "commit", "--quiet", "--amend", "--no-edit",
    ]);
    second.cycleCommit = git(second.runDir, ["rev-parse", "HEAD"]).stdout.trim();

    const overlap = await publishValidatedCycle({
      ...second,
      repoRoot: second.controller,
      remoteName: "origin",
      runId: "overlap",
    });
    assert.equal(overlap.status, "review");
    assert.match(overlap.reason, /same canonical data path/u);
    assert.deepEqual(overlap.overlap, ["data/current/summary.json"]);
  } finally {
    await rm(second.root, { recursive: true, force: true });
  }
});

test("public delivery waits through stale or failed responses and accepts a code-only descendant", async () => {
  const fixture = await createFixture();
  let server;
  try {
    const published = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "delivery",
    });
    assert.equal(published.status, "awaiting-public");
    server = await startFakePublic(fixture);

    await writeJson(server.modeFile, { commit: fixture.baseHead });
    const stale = await verifyPendingPublication({
      pendingPath: fixture.pendingPath,
      publicUrl: server.url,
      timeoutMs: 0,
      intervalMs: 10,
    });
    assert.equal(stale.status, "awaiting-public");
    assert.match(stale.lastError, /research state|candidate data tree/u);

    await writeJson(server.modeFile, { invalid: true });
    const invalid = await resumePendingPublication({
      repoRoot: fixture.controller,
      remoteName: "origin",
      candidateRoot: fixture.candidateRoot,
      pendingPath: fixture.pendingPath,
      publicUrl: server.url,
      timeoutMs: 0,
      intervalMs: 10,
    });
    assert.equal(invalid.status, "awaiting-public");
    assert.ok(invalid.lastError);

    await writeJson(server.modeFile, { fail: true });
    const failed = await resumePendingPublication({
      repoRoot: fixture.controller,
      remoteName: "origin",
      candidateRoot: fixture.candidateRoot,
      pendingPath: fixture.pendingPath,
      publicUrl: server.url,
      timeoutMs: 0,
      intervalMs: 10,
    });
    assert.equal(failed.status, "awaiting-public");
    assert.match(failed.lastError, /HTTP 503/u);

    const descendant = pushCodeOnlyCommit(fixture, "post-research code descendant");
    await writeJson(server.modeFile, {});
    const verified = await resumePendingPublication({
      repoRoot: fixture.controller,
      remoteName: "origin",
      candidateRoot: fixture.candidateRoot,
      pendingPath: fixture.pendingPath,
      publicUrl: server.url,
      timeoutMs: 5_000,
      intervalMs: 50,
    });
    assert.equal(verified.status, "verified");
    assert.equal(verified.servedCommit, descendant);
    assert.equal(verified.cycleStartedAt, fixture.cycleStartedAt);
    assert.ok(verified.verifiedAt > verified.cycleStartedAt);
  } finally {
    if (server?.child) server.child.kill();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("publication recovers after Git accepts the prepared commit but the runner restarts", async () => {
  const fixture = await createFixture();
  let server;
  try {
    const published = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "restart-after-push",
    });
    assert.equal(published.status, "awaiting-public");

    const prepared = JSON.parse(await readFile(fixture.pendingPath, "utf8"));
    prepared.status = "prepared";
    delete prepared.gitAcceptedAt;
    delete prepared.acceptedRemoteHead;
    delete prepared.pushResult;
    await writeJson(fixture.pendingPath, prepared);

    server = await startFakePublic(fixture);
    await writeJson(server.modeFile, { commit: fixture.baseHead });
    const resumed = await resumePendingPublication({
      repoRoot: fixture.controller,
      remoteName: "origin",
      candidateRoot: fixture.candidateRoot,
      pendingPath: fixture.pendingPath,
      publicUrl: server.url,
      timeoutMs: 0,
      intervalMs: 10,
    });
    assert.equal(resumed.status, "awaiting-public");
    assert.equal(resumed.pushResult, "confirmed-after-runner-restart");
    assert.ok(resumed.gitAcceptedAt);
    assert.equal(resumed.cycleStartedAt, fixture.cycleStartedAt);
  } finally {
    if (server?.child) server.child.kill();
    await rm(fixture.root, { recursive: true, force: true });
  }
});
