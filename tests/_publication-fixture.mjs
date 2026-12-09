import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const sourceRepo = resolve(".");
let templateRoot = "";
let templateBare = "";
let templateHead = "";

export async function initPublicationTemplate() {
  if (templateBare) return;
  templateRoot = await mkdtemp(join(tmpdir(), "borderclash-pub-template-"));
  templateBare = join(templateRoot, "template.git");
  const fileUrl = `file:///${sourceRepo.replaceAll("\\", "/").replace(/^\/+/u, "")}`;
  git(templateRoot, ["clone", "--quiet", "--depth", "1", "--bare", fileUrl, templateBare]);
  templateHead = git(templateRoot, ["--git-dir", templateBare, "rev-parse", "HEAD"]).stdout.trim();
  git(templateRoot, ["--git-dir", templateBare, "update-ref", "refs/heads/main", templateHead]);
}

export async function cleanupPublicationTemplate() {
  if (templateRoot) await rm(templateRoot, { recursive: true, force: true });
  templateRoot = "";
  templateBare = "";
  templateHead = "";
}

export function run(file, args, cwd, allowFailure = false) {
  const result = spawnSync(file, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) {
    throw new Error(`${file} ${args.join(" ")} failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
  return result;
}

export function git(cwd, args, allowFailure = false) {
  return run("git", args, cwd, allowFailure);
}

export async function writeJson(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export async function createFixture() {
  const root = await mkdtemp(join(tmpdir(), "borderclash-publication-"));
  const controller = join(root, "controller");
  const remote = join(root, "remote.git");
  const runDir = join(root, "run");
  const candidateRoot = join(root, "candidates");
  const pendingPath = join(root, "runtime", "pending-publication.json");

  await cp(templateBare, remote, { recursive: true });
  const baseHead = templateHead;
  git(root, ["clone", "--quiet", "--shared", "--no-checkout", remote, controller]);
  git(controller, ["checkout", "--quiet", "--detach", baseHead]);
  git(root, ["clone", "--quiet", "--shared", "--no-checkout", remote, runDir]);
  git(runDir, ["checkout", "--quiet", "--detach", baseHead]);
  const statePath = join(runDir, "data", "research-state.json");
  const state = JSON.parse(await readFile(statePath, "utf8"));
  state.lastResearchAt = Number(state.lastResearchAt) + 1000;
  state.nextRunAt = state.lastResearchAt + Number(state.lastCycleInterval || 24) * 3_600_000;
  state.researchCycleCount = Number(state.researchCycleCount) + 1;
  await writeJson(statePath, state);
  git(runDir, ["add", "data/research-state.json"]);
  git(runDir, [
    "-c", "user.name=Fixture",
    "-c", "user.email=fixture@example.invalid",
    "commit", "--quiet", "-m", "fixture research cycle",
  ]);
  const cycleCommit = git(runDir, ["rev-parse", "HEAD"]).stdout.trim();
  const cycleStartedAt = Date.now() - 45 * 60_000;

  return {
    root,
    controller,
    remote,
    runDir,
    candidateRoot,
    pendingPath,
    baseHead,
    cycleCommit,
    cycleStartedAt,
    expectedResearchState: {
      lastResearchAt: state.lastResearchAt,
      nextRunAt: state.nextRunAt,
    },
  };
}

export function pushCodeOnlyCommit(fixture, message = "fixture code push") {
  const work = join(fixture.root, `code-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  git(fixture.root, ["clone", "--quiet", "--branch", "main", fixture.remote, work]);
  writeFileSyncUtf8(join(work, "README.md"), "\nfixture code-only descendant\n", true);
  git(work, ["add", "README.md"]);
  git(work, [
    "-c", "user.name=Fixture",
    "-c", "user.email=fixture@example.invalid",
    "commit", "--quiet", "-m", message,
  ]);
  git(work, ["push", "--quiet", "origin", "HEAD:main"]);
  return git(work, ["rev-parse", "HEAD"]).stdout.trim();
}

export function writeFileSyncUtf8(path, text, append = false) {
  if (append) appendFileSync(path, text, "utf8");
  else writeFileSync(path, text, "utf8");
}

export async function startFakePublic(fixture) {
  const portFile = join(fixture.root, "fake-public.port");
  const modeFile = join(fixture.root, "fake-public-mode.json");
  const workDir = join(fixture.root, "fake-public-work");
  const child = spawn(process.execPath, [
    resolve("tests", "automation", "fake-public.mjs"),
    "--remote", fixture.remote,
    "--port-file", portFile,
    "--work-dir", workDir,
    "--mode-file", modeFile,
  ], {
    cwd: sourceRepo,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const port = Number((await readFile(portFile, "utf8")).trim());
      if (port > 0) return { child, modeFile, url: `http://127.0.0.1:${port}/data/dashboard.json` };
    } catch {
      // Server has not published its port yet.
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  child.kill();
  throw new Error("fake public endpoint did not start");
}
