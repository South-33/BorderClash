# BorderClash

**An automated news monitor that turns messy multi-country reporting into one clean, sourced timeline.**

**Live site:** [border-clash.vercel.app](https://border-clash.vercel.app/)

BorderClash tracks the Thailand-Cambodia border situation automatically. On a schedule, an AI research pipeline gathers Cambodian, Thai, and international reporting, checks the data for duplicate stories and broken links, and publishes a clean summary and timeline in **English, Khmer, and Thai** without manual editing.

| Languages | Media Perspectives | Updates |
| --- | --- | --- |
| 3 (English, Khmer, Thai) | Cambodian, Thai, International | Automated on a schedule (zero manual editing) |

```mermaid
flowchart LR
    A["Scheduled AI Research
(Cambodian, Thai & Intl News)"] --> B["Structured Data
(Timeline & Current Picture)"]
    B --> C["Automatic Checks
(Duplicates, Dead Links, Format)"]
    C --> D["Live 3-Language Site
(border-clash.vercel.app)"]
```

## What It Does

- **One clear picture instead of scattered headlines:** Pulls together Cambodian, Thai, and international sources so ordinary readers can follow what happened in one place.
- **Honest about sources and uncertainty:** Every entry keeps its original source link, and disputed claims are clearly labeled instead of being presented as confirmed facts.
- **Self-checking pipeline:** Before anything goes live, automated validation checks formatting, catches duplicate stories, verifies source links, and checks translations.
- **Updates on its own:** When a scheduled run finds verified changes, it commits the structured record and redeploys the public website automatically.

## Built With

- **Website:** Next.js, React, TypeScript, Tailwind CSS, Vercel
- **Automation & Validation:** Node.js, Git-backed structured JSON/JSONL records, automated validation & test suite

<details>
<summary><strong>Developer & production operations docs</strong></summary>

### Repository layout

- `src/` - Next.js public monitor UI
- `data/` - Canonical Git-tracked research record (`current/`, `news/`, `timeline/`, `research-state.json`)
- `research/` - Agent harness, CLI, validation, evidence tooling, and scheduling
- `scripts/` - Static data generation and build helpers
- `tests/` - Deterministic unit tests and fake-agent automation harness
- `benchmarks/` - Optional model development benchmarks

### Local development

```powershell
pnpm install
pnpm dev
```

Checks (fake-agent automation tests do not call live models):

```powershell
pnpm test
pnpm validate
pnpm test:automation
pnpm build
```

### Production runner (South Server)

Production cycles run on South Server (Ubuntu) under a singleton process mutex managed by a one-shot `systemd` timer (`Asia/Phnom_Penh`). Private publisher-evidence archives (`~/.borderclash/evidence`) and cycle review reports (`.work/runner/history/INDEX.md`) stay local to South Server outside Git.

```sh
pwsh -NoProfile -File research/automation/control.ps1 status
pwsh -NoProfile -File research/automation/control.ps1 pause
pwsh -NoProfile -File research/automation/control.ps1 resume
pwsh -NoProfile -File research/automation/control.ps1 run-now
journalctl --user -u borderclash-research -n 30
```

Routine research CLI helpers:

```powershell
pnpm research --help
pnpm research context
pnpm research source <url>
pnpm research record <record-id>
pnpm research review
```

</details>
