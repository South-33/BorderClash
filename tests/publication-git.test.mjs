import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { publishValidatedCycle } from "../research/automation/publish-candidate.mjs";
import {
  cleanupPublicationTemplate,
  createFixture,
  git,
  initPublicationTemplate,
  pushCodeOnlyCommit,
} from "./_publication-fixture.mjs";

before(initPublicationTemplate);
after(cleanupPublicationTemplate);

test("publication reconciles code-only movement and confirms a lost push result", async () => {
  const fixture = await createFixture();
  try {
    pushCodeOnlyCommit(fixture);
    const result = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "code-only",
      simulateLostPushResult: true,
    });
    assert.equal(result.status, "awaiting-public");
    assert.equal(result.cycleStartedAt, fixture.cycleStartedAt);
    assert.equal(result.pushResult, "ambiguous-but-confirmed");
    const remoteHead = git(fixture.controller, ["--git-dir", fixture.remote, "rev-parse", "refs/heads/main"]).stdout.trim();
    assert.equal(remoteHead, result.candidateCommit);
    assert.notEqual(result.remoteBase, fixture.baseHead);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("publication retries a push race on non-overlapping code", async () => {
  const fixture = await createFixture();
  try {
    let raced = false;
    const racedResult = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "push-race",
      beforePush: async ({ attempt }) => {
        if (attempt === 1 && !raced) {
          raced = true;
          pushCodeOnlyCommit(fixture, "race code push");
        }
      },
    });
    assert.equal(racedResult.status, "awaiting-public");
    assert.equal(racedResult.pushAttempt, 2);
  } finally {
    await rm(fixture.root, { recursive: true, force: true });
  }
});

test("publication validates with current main instead of agent-workspace code", async () => {
  const fixture = await createFixture();
  const priorDeployHook = process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
  try {
    await writeFile(
      join(fixture.runDir, "research", "validate.mjs"),
      'throw new Error("agent workspace validator executed");\n',
      "utf8",
    );
    await writeFile(
      join(fixture.runDir, "scripts", "generate-public.mjs"),
      'throw new Error("agent workspace generator executed");\n',
      "utf8",
    );

    const trusted = join(fixture.root, "trusted-main");
    git(fixture.root, ["clone", "--quiet", "--branch", "main", fixture.remote, trusted]);
    for (const relativePath of ["research/validate.mjs", "scripts/generate-public.mjs"]) {
      const path = join(trusted, ...relativePath.split("/"));
      const source = await readFile(path, "utf8");
      await writeFile(
        path,
        'if (process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK) throw new Error("publication secret leaked into final validation");\n' + source,
        "utf8",
      );
    }
    git(trusted, ["add", "research/validate.mjs", "scripts/generate-public.mjs"]);
    git(trusted, [
      "-c", "user.name=Fixture",
      "-c", "user.email=fixture@example.invalid",
      "commit", "--quiet", "-m", "fixture trusted validation boundary",
    ]);
    git(trusted, ["push", "--quiet", "origin", "HEAD:main"]);
    process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = "https://runner-only.invalid/deploy";

    const result = await publishValidatedCycle({
      ...fixture,
      repoRoot: fixture.controller,
      remoteName: "origin",
      runId: "trusted-publication-code",
    });
    assert.equal(result.status, "awaiting-public");
    assert.ok(result.candidateCommit);
  } finally {
    if (priorDeployHook === undefined) delete process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK;
    else process.env.BORDERCLASH_VERCEL_DEPLOY_HOOK = priorDeployHook;
    await rm(fixture.root, { recursive: true, force: true });
  }
});
