import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, rm } from "node:fs/promises";
import test, { after, before } from "node:test";
import {
  publishValidatedCycle,
  verifyPendingPublication,
} from "../research/automation/publish-candidate.mjs";
import {
  cleanupPublicationTemplate,
  createFixture,
  initPublicationTemplate,
  startFakePublic,
  writeJson,
} from "./_publication-fixture.mjs";

before(initPublicationTemplate);
after(cleanupPublicationTemplate);


test("failed deployment can trigger one runner-only deploy hook and still requires public verification", async () => {
  const fixture = await createFixture();
  let publicServer;
  let hookServer;
  const priorHook = process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
  try {
    const published = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "deploy-retry",
    });
    assert.equal(published.status, "awaiting-public");
    publicServer = await startFakePublic(fixture);
    await writeJson(publicServer.modeFile, { fail: true });

    let hookCount = 0;
    hookServer = createServer(async (request, response) => {
      if (request.method !== "POST") {
        response.writeHead(405).end();
        return;
      }
      hookCount += 1;
      await writeJson(publicServer.modeFile, {});
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
    await new Promise((resolvePromise) => hookServer.listen(0, "127.0.0.1", resolvePromise));
    const hookAddress = hookServer.address();
    process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = `http://127.0.0.1:${hookAddress.port}/deploy`;

    const verified = await verifyPendingPublication({
      pendingPath: fixture.pendingPath,
      publicUrl: publicServer.url,
      timeoutMs: 2_000,
      intervalMs: 50,
    });
    assert.equal(verified.status, "verified");
    assert.equal(hookCount, 1);
    assert.equal(verified.deployHookAttempts, 1);
    assert.ok(Number(verified.deployHookTriggeredAt) > 0);
    const pendingText = await readFile(fixture.pendingPath, "utf8");
    assert.doesNotMatch(pendingText, /127\.0\.0\.1:\d+\/deploy/u);
  } finally {
    if (priorHook === undefined) delete process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
    else process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = priorHook;
    if (hookServer) await new Promise((resolvePromise) => hookServer.close(resolvePromise));
    if (publicServer?.child) publicServer.child.kill();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("failed deploy hook is rate-limited while publication remains pending", async () => {
  const fixture = await createFixture();
  let publicServer;
  let hookServer;
  const priorHook = process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
  try {
    await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "deploy-hook-rate-limit",
    });
    publicServer = await startFakePublic(fixture);
    await writeJson(publicServer.modeFile, { fail: true });

    let hookCount = 0;
    hookServer = createServer((_request, response) => {
      hookCount += 1;
      response.writeHead(503).end();
    });
    await new Promise((resolvePromise) => hookServer.listen(0, "127.0.0.1", resolvePromise));
    const hookAddress = hookServer.address();
    process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = `http://127.0.0.1:${hookAddress.port}/deploy`;

    const pending = await verifyPendingPublication({
      pendingPath: fixture.pendingPath,
      publicUrl: publicServer.url,
      timeoutMs: 350,
      intervalMs: 25,
    });
    assert.equal(pending.status, "awaiting-public");
    assert.equal(hookCount, 1);
    assert.equal(pending.deployHookAttempts, 1);
    assert.match(pending.deployHookError, /HTTP 503/u);
  } finally {
    if (priorHook === undefined) delete process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
    else process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = priorHook;
    if (hookServer) await new Promise((resolvePromise) => hookServer.close(resolvePromise));
    if (publicServer?.child) publicServer.child.kill();
    await rm(fixture.root, { recursive: true, force: true });
  }
});

