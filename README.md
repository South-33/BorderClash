# BorderClash

An automated news site tracking the Thailand-Cambodia border in English, Khmer, and Thai.

**Live site:** [border-clash.vercel.app](https://border-clash.vercel.app/)

## Why I built it

Border news is scattered across Cambodian, Thai, and international outlets, and different sides often report conflicting versions of the same event. BorderClash puts them side by side in one timeline so anyone can follow what happened without digging through dozens of posts.

Every entry keeps its original source link, and disputed claims are labeled as disputed instead of stated as fact.

## How it works

```mermaid
flowchart LR
    A["Wake Up on Schedule"] --> B["Research & Verify Sources"]
    B --> C["Update Site if Changed"]
    C --> D["Pick Next Run Time"]
    D --> A
```

- **Self-scheduling loop:** Each run wakes up at the time chosen by the previous run, checks what changed, and schedules the next check-in.
- **Verify before publishing:** Before touching the timeline, the pipeline checks source links, catches duplicate stories, and validates formatting and translations across English, Khmer, and Thai.
- **Only updates when needed:** If nothing meaningful changed, the site stays untouched. When something real happens, the verified record commits to Git and redeploys on Vercel.

## Built with

Next.js, React, TypeScript, Tailwind CSS, Node.js, and Vercel.

## Run locally

```bash
pnpm install
pnpm dev
```
