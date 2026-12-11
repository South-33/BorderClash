import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  buildAgentEnvironment,
  isAgentCredentialEnvironmentKey,
} from "../research/automation/agent-environment.mjs";
import { buildSchedulerPlan, resolveSchedulerState } from "../research/automation/scheduler-plan.mjs";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60_000;
const NOW = 1_800_000_000_000;

test("agent environment removes publication and ambient Git credentials", () => {
  const baseEnv = {
    PATH: "fixture-path",
    GITHUB_TOKEN: "secret",
    GH_TOKEN: "secret",
    VERCEL_TOKEN: "secret",
    BORDERCLASH_DEPLOY_TOKEN: "secret",
    GIT_ASKPASS: "askpass",
    SSH_AUTH_SOCK: "agent",
    SSH_AGENT_PID: "123",
    GIT_SSH_COMMAND: "ssh fixture",
  };
  const cwd = join("C:\\", "fixture", "workspace");
  const env = buildAgentEnvironment(cwd, { baseEnv, platform: "win32" });

  assert.equal(env.PATH, "fixture-path");
  for (const key of Object.keys(baseEnv).filter(isAgentCredentialEnvironmentKey)) {
    assert.equal(env[key], undefined, key + " should not reach the model child");
  }
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.GCM_INTERACTIVE, "never");
  assert.equal(env.GCM_CREDENTIAL_STORE, "none");
  assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
  assert.equal(env.GIT_CONFIG_GLOBAL, "NUL");
  assert.match(env.GH_CONFIG_DIR, /agent-gh-config$/u);
  assert.equal(env.GH_PROMPT_DISABLED, "1");
});

test("schedule policy preserves target clock phase, skips missed slots, and anchors manual runs", () => {
  const escapedPolicy = resolve("research", "automation", "schedule-policy.ps1").replaceAll("'", "''");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `. '${escapedPolicy}'`,
    `$a = Get-NextResearchTargetAt -ScheduledTargetAt ${NOW} -CompletedAt ${NOW + 2 * MINUTE} -IntervalHours 24`,
    `$b = Get-NextResearchTargetAt -ScheduledTargetAt ${NOW} -CompletedAt ${NOW + 26 * HOUR} -IntervalHours 24`,
    `$c = Get-NextResearchTargetAt -ScheduledTargetAt 0 -CompletedAt ${NOW} -IntervalHours 4`,
    'Write-Output "$a,$b,$c"',
  ].join("\r\n");
  const shell = process.platform === "win32" ? "powershell.exe" : "pwsh";
  const result = spawnSync(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(result.status, 0, result.stderr);
  const [preserved, skipped, manual] = result.stdout.trim().split(",").map(Number);
  assert.equal(preserved, NOW + 24 * HOUR);
  assert.equal(skipped, NOW + 48 * HOUR);
  assert.equal(manual, NOW + 4 * HOUR);
});

test("scheduler wakes exactly ten minutes before the public target", () => {
  const targetAt = NOW + 90 * MINUTE;
  const plan = buildSchedulerPlan({
    state: { nextRunAt: targetAt, isPaused: false },
    control: { paused: false, stopped: false },
    runtime: { status: "published" },
    nowMs: NOW,
  });

  assert.deepEqual(plan, {
    action: "arm",
    runDue: false,
    wakeAt: targetAt - 10 * MINUTE,
    reason: "next_target",
    targetAt,
    startAt: targetAt - 10 * MINUTE,
  });
});

test("scheduler retries five minutes later when the start window is already due", () => {
  const targetAt = NOW + 5 * MINUTE;
  const plan = buildSchedulerPlan({
    state: { nextRunAt: targetAt, isPaused: false },
    control: { paused: false, stopped: false },
    runtime: { status: "published" },
    nowMs: NOW,
  });

  assert.equal(plan.action, "arm");
  assert.equal(plan.runDue, true);
  assert.equal(plan.reason, "due_retry");
  assert.equal(plan.wakeAt, NOW + 5 * MINUTE);
  assert.equal(plan.targetAt, targetAt);
});

test("recoverable research states use a five-minute retry regardless of the next target", () => {
  for (const status of ["running", "resumable", "ready", "retry"]) {
    const plan = buildSchedulerPlan({
      state: { nextRunAt: NOW + 24 * 60 * MINUTE, isPaused: false },
      control: { paused: false, stopped: false },
      runtime: { status },
      nowMs: NOW,
    });
    assert.equal(plan.action, "arm");
    assert.equal(plan.runDue, true);
    assert.equal(plan.wakeAt, NOW + 5 * MINUTE);
    assert.equal(plan.reason, "recovery_" + status);
  }
});

test("pending public delivery never preempts the next research target", () => {
  const targetAt = NOW + 24 * 60 * MINUTE;
  const plan = buildSchedulerPlan({
    state: { nextRunAt: targetAt, isPaused: false },
    control: {},
    runtime: { status: "pending-publication" },
    nowMs: NOW,
  });

  assert.deepEqual(plan, {
    action: "arm",
    runDue: false,
    wakeAt: targetAt - 10 * MINUTE,
    reason: "next_target",
    targetAt,
    startAt: targetAt - 10 * MINUTE,
  });
});

test("operator and review holds leave no active timer", () => {
  assert.deepEqual(
    buildSchedulerPlan({
      state: { nextRunAt: NOW + 60 * MINUTE, isPaused: false },
      control: { stopped: true },
      runtime: { status: "published" },
      nowMs: NOW,
    }),
    { action: "stop", runDue: false, reason: "operator_stopped" },
  );
  assert.deepEqual(
    buildSchedulerPlan({
      state: { nextRunAt: NOW + 60 * MINUTE, isPaused: true },
      control: {},
      runtime: { status: "published" },
      nowMs: NOW,
    }),
    { action: "stop", runDue: false, reason: "paused" },
  );
  assert.deepEqual(
    buildSchedulerPlan({
      state: { nextRunAt: NOW + 60 * MINUTE, isPaused: false },
      control: {},
      runtime: { status: "review" },
      nowMs: NOW,
    }),
    { action: "stop", runDue: false, reason: "review_hold" },
  );
});

test("missing target state retries instead of spinning or silently stopping", () => {
  const plan = buildSchedulerPlan({
    state: { isPaused: false },
    control: {},
    runtime: { status: "published" },
    nowMs: NOW,
  });
  assert.equal(plan.action, "arm");
  assert.equal(plan.runDue, true);
  assert.equal(plan.reason, "missing_target_retry");
  assert.equal(plan.wakeAt, NOW + 5 * MINUTE);
});

test("verified delivery state overrides a stale production checkout after publication", () => {
  const stale = { lastResearchAt: NOW - 24 * 60 * MINUTE, nextRunAt: NOW + 10 * MINUTE };
  const runtime = { runId: "20261122T000000000Z", status: "published" };
  const delivered = {
    status: "verified",
    runId: runtime.runId,
    expectedResearchState: {
      lastResearchAt: NOW,
      nextRunAt: NOW + 24 * 60 * MINUTE,
    },
  };
  const effective = resolveSchedulerState(stale, runtime, delivered);
  assert.equal(effective.lastResearchAt, NOW);
  assert.equal(effective.nextRunAt, NOW + 24 * 60 * MINUTE);

  const plan = buildSchedulerPlan({
    state: effective,
    control: {},
    runtime,
    nowMs: NOW,
  });
  assert.equal(plan.reason, "next_target");
  assert.equal(plan.runDue, false);
  assert.equal(plan.wakeAt, NOW + (24 * 60 - 10) * MINUTE);
});

test("older delivery receipts never override newer checkout state", () => {
  const current = { lastResearchAt: NOW, nextRunAt: NOW + 24 * 60 * MINUTE };
  const runtime = { runId: "20261121T000000000Z", status: "published" };
  const delivery = {
    status: "verified",
    runId: runtime.runId,
    expectedResearchState: {
      lastResearchAt: NOW - 60 * MINUTE,
      nextRunAt: NOW + 60 * MINUTE,
    },
  };
  assert.equal(resolveSchedulerState(current, runtime, delivery), current);
});

test("Vercel auto-deploys only main", () => {
  const config = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
  assert.equal(config.git?.deploymentEnabled?.["*"], false);
  assert.equal(config.git?.deploymentEnabled?.main, true);
});

test("production research runs from main through the owned scheduler", () => {
  const production = fs.readFileSync("research/automation/run-scheduled.ps1", "utf8");
  const schedulePolicy = fs.readFileSync("research/automation/schedule-policy.ps1", "utf8");
  const platform = fs.readFileSync("research/automation/platform.ps1", "utf8");
  const runner = fs.readFileSync("research/automation/run-cycle.ps1", "utf8");
  const supervisor = fs.readFileSync("research/automation/agy-supervisor.mjs", "utf8");
  const supervised = fs.readFileSync("research/automation/run-supervised.ps1", "utf8");
  const linuxInstaller = fs.readFileSync("research/automation/install-scheduler.sh", "utf8");
  const rearmScheduler = fs.readFileSync("research/automation/rearm-scheduler.sh", "utf8");
  const schedulerPlan = fs.readFileSync("research/automation/scheduler-plan.mjs", "utf8");
  assert.doesNotMatch(linuxInstaller, /OnUnitInactiveSec=/);
  assert.doesNotMatch(linuxInstaller, /OnBootSec=/);
  assert.match(linuxInstaller, /ExecStopPost=.*rearm-scheduler\.sh/);
  assert.match(linuxInstaller, /rearm-scheduler\.sh/);
  assert.match(linuxInstaller, /WantedBy=default\.target/);
  assert.match(linuxInstaller, /enable borderclash-research\.service/);
  assert.match(linuxInstaller, /Linger --value/);
  assert.match(linuxInstaller, /KillMode=control-group/);
  assert.match(linuxInstaller, /DBUS_SESSION_BUS_ADDRESS/);
  assert.doesNotMatch(linuxInstaller, /After=network-online\.target/);
  assert.match(rearmScheduler, /OnCalendar=\$wake_calendar \$schedule_timezone/);
  assert.match(rearmScheduler, /Persistent=true/);
  assert.match(rearmScheduler, /AccuracySec=1s/);
  assert.match(rearmScheduler, /RandomizedDelaySec=0/);
  assert.match(rearmScheduler, /schedule_timezone="Asia\/Phnom_Penh"/);
  assert.match(schedulerPlan, /DEFAULT_LEAD_MINUTES = 10/);
  assert.match(schedulerPlan, /DEFAULT_RETRY_MINUTES = 5/);
  assert.match(schedulerPlan, /reason: "due_retry"/);
  assert.match(schedulerPlan, /reason: "next_target"/);

  assert.match(production, /git.+fetch.+main/s);
  assert.match(production, /FetchAttempts = 6/);
  assert.match(production, /FetchRetrySeconds = 30/);
  assert.match(production, /function Invoke-BoundedFetch/);
  assert.match(production, /function Test-SharedCredentialReady/);
  assert.match(production, /org\.freedesktop\.secrets/);
  assert.match(production, /collection\/login/);
  assert.match(production, /aliases\/default/);
  assert.match(production, /credentialReady/);
  assert.match(production, /SKIP: shared credential/);
  assert.match(production, /for \(\$attempt = 1; \$attempt -le \$FetchAttempts; \$attempt\+\+\)/);
  assert.match(production, /Start-Sleep -Seconds \$FetchRetrySeconds/);
  assert.match(production, /failed after \$FetchAttempts bounded attempts/);
  assert.match(production, /git.+status.+--porcelain/s);
  assert.match(production, /git.+merge.+--ff-only.+main/s);
  assert.doesNotMatch(production, /git.+reset.+--hard/s);
  assert.match(production, /research\\automation\\run-cycle\.ps1/);
  assert.match(production, /scheduler-plan\.mjs/);
  assert.match(production, /function Get-SchedulerPlan/);
  assert.match(production, /-Publish/);
  assert.match(production, /-ScheduledTargetAt \$scheduledTargetAt/);
  assert.match(production, /SKIP: scheduler/);
  const firstPlanCheck = production.indexOf("$schedulerPlan = Get-SchedulerPlan");
  const fetchIndex = production.lastIndexOf("Invoke-BoundedFetch");
  const mergeIndex = production.lastIndexOf('merge", "--ff-only"');
  const secondPlanCheck = production.lastIndexOf("$schedulerPlan = Get-SchedulerPlan");
  assert.ok(firstPlanCheck >= 0 && firstPlanCheck < fetchIndex, "scheduler planner must gate Git/network work");
  assert.ok(secondPlanCheck > mergeIndex, "scheduler planner must re-check the synced target before starting research");
  assert.ok(
    production.indexOf("if (-not (Test-SharedCredentialReady))") < production.lastIndexOf("Invoke-BoundedFetch"),
    "scheduler must wait for shared credentials before Git/network work",
  );
  assert.match(production, /Write-Output \$script:preflightMessage/);
  assert.match(schedulePolicy, /Get-NextResearchTargetAt/);
  assert.doesNotMatch(schedulePolicy, /ResearchLead|CadenceWarning|TimeDue|LEAD_MINUTES/);
  assert.match(runner, /\[int64\]\$ScheduledTargetAt = 0/);
  assert.match(runner, /PSBoundParameters\.ContainsKey\("ScheduledTargetAt"\)/);
  assert.match(runner, /scheduledTargetAt = \$cycleScheduledTargetAt/);
  assert.doesNotMatch(runner, /StartLeadMinutes/);
  assert.doesNotMatch(platform, /agy-unattended/);
  assert.match(platform, /Get-Command agy /);
  assert.match(linuxInstaller, /PATH=\/usr\/local\/bin:\$HOME\/\.local\/bin/);

  assert.match(runner, /\[int\]\$TimeoutMinutes = 0/);
  assert.match(runner, /\$productionModel = "gemini-4-hydrogen-high"/);
  assert.doesNotMatch(runner, /BORDERCLASH_RESEARCH_MODEL/);
  assert.doesNotMatch(runner, /\[string\]\$Model/);
  assert.match(runner, /capture-changed/u);
  assert.match(runner, /canonical validation will continue/u);
  assert.match(runner, /Evidence identity review required for a manually edited article/u);
  assert.match(runner, /Real BorderClash research may run only on SouthServer/);
  assert.match(runner, /agy-supervisor\.mjs/);
  assert.match(runner, /AGY_SESSION\.json/);
  assert.match(runner, /runner_interrupted_after_success/);
  assert.match(runner, /runner_interrupted_after_error/);
  assert.match(runner, /RECOVER:.*validating without another model call/);
  assert.doesNotMatch(runner, /AGY_ERROR:/, "PowerShell must not parse AGY stderr protocol");

  assert.match(supervisor, /--output-format"[\s\S]+"stream-json"/);
  assert.match(supervisor, /--input-format"[\s\S]+"stream-json"/);
  assert.match(supervisor, /"--print="/);
  assert.match(supervisor, /stdio: \["pipe", "pipe", "pipe"\]/);
  assert.match(supervisor, /event: "user"/);
  assert.match(supervisor, /child\.stdin\.end\(JSON\.stringify\(inputMessage\)/);
  assert.doesNotMatch(supervisor, /agyArgs\.push\([\s\S]{0,120}"-p",\s*prompt/u);
  assert.match(supervisor, /--settings/);
  assert.match(supervisor, /"--sandbox"/);
  assert.match(runner, /unsandboxed\(\*\)/);
  assert.match(runner, /Join-Path \$runtimeRoot "systemd"/);
  assert.match(runner, /Join-Path \$runtimeRoot "keyring"/);
  assert.match(runner, /Join-Path \$runtimeRoot "gcr"/);
  assert.match(runner, /Join-Path \$runtimeRoot "gnupg"/);
  assert.match(runner, /Join-Path \$runtimeRoot "openssh_agent"/);
  assert.match(runner, /\.local\/share\/keyrings/);
  assert.match(supervisor, /event\.event === "init"/);
  assert.match(supervisor, /conversationId/);
  assert.match(supervisor, /maxImmediateRecoveries = 1/);
  assert.match(supervisor, /RETRY:/);
  assert.match(supervisor, /timeoutMinutes > 0/);
  assert.match(supervisor, /recoveryReason === "print_timeout".*activeTimeoutMinutes = 0/s);

  assert.match(supervised, /Real supervised BorderClash research may run only on SouthServer/);
  assert.match(supervised, /BORDERCLASH_EVIDENCE_ARCHIVE/);
  assert.match(supervised, /BORDERCLASH_EVIDENCE_BACKUP/);
  assert.match(supervised, /publicationEnabled = \$false/);
  assert.match(supervised, /"Global\\BorderClashResearchCycle"/);
  assert.match(supervised, /-RunsRoot/);
  assert.match(supervised, /-RuntimeDir/);
  assert.match(supervised, /-LogDir/);
  assert.match(supervised, /SUPERVISED: publication disabled/);
  assert.doesNotMatch(supervised, /["']-Publish["']/u);
  assert.match(supervised, /Supervised work and evidence roots must stay outside the Git checkout/);
  assert.match(supervised, /ResearchPnpm/);
  assert.match(supervised, /SUPERVISED_REPORT\.json/);
  assert.match(supervised, /archive-verify/);
  assert.match(supervised, /archive-restore/);
});

test("side perspective summaries have no decorative wrapping quotes", () => {
  const dashboard = fs.readFileSync("src/app/DashboardClient.tsx", "utf8");
  assert.doesNotMatch(dashboard, /“\{getPerspectiveSummary\(/u);
  assert.doesNotMatch(dashboard, /getPerspectiveSummary\([^)]*\)\}”/u);
});

test("buildSchedulerPlan property: holds dominate and armed plans strictly wake in the future across all 504 states", () => {
  const nextRunValues = [
    undefined, null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY,
    NOW - 60 * MINUTE, NOW, NOW + 5 * MINUTE, NOW + 10 * MINUTE, NOW + 10 * MINUTE + 1, NOW + 24 * 60 * MINUTE,
  ];
  const controls = [{}, { paused: true }, { stopped: true }];
  const runtimes = [
    {}, { status: "published" }, { status: "running" }, { status: "resumable" },
    { status: "ready" }, { status: "retry" }, { status: "pending-publication" }, { status: "review" },
  ];
  for (const nextRunAt of nextRunValues) {
    for (const isPaused of [false, true]) {
      for (const control of controls) {
        for (const runtime of runtimes) {
          const plan = buildSchedulerPlan({ state: { nextRunAt, isPaused }, control, runtime, nowMs: NOW });
          const shouldStop = Boolean(control.stopped || control.paused || isPaused || runtime.status === "review");
          if (shouldStop) {
            assert.equal(plan.action, "stop");
            assert.equal(plan.runDue, false);
          } else {
            assert.equal(plan.action, "arm");
            assert.ok(Number.isFinite(plan.wakeAt) && plan.wakeAt > NOW, `expected future wakeAt, got ${plan.wakeAt}`);
          }
        }
      }
    }
  }
});
