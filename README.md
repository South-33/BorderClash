# BorderClash

An automated news site tracking the Thailand-Cambodia border in English, Khmer, and Thai.

**Live site:** [border-clash.vercel.app](https://border-clash.vercel.app/)

## Why I built it

Border news is scattered across Cambodian, Thai, and international outlets, and different sides often tell very different versions of the same event. BorderClash puts them side by side in one timeline so anyone can follow what happened without digging through dozens of posts.

Every entry keeps its original source link, and disputed claims are labeled as disputed instead of stated as fact.

## How it works

```mermaid
flowchart LR
    A["Collect News"] --> B["Update Timeline Data"]
    B --> C["Check Links & Duplicates"]
    C --> D["Publish Live Site"]
```

- **Scheduled updates:** Runs on a schedule to pull Cambodian, Thai, and international reporting into structured timeline and summary files.
- **Automatic checks:** Before anything goes live, validation checks the file format, catches duplicate stories, and tests source links so dead links do not end up on the site.
- **Three languages:** Keeps English, Khmer, and Thai in sync on every update.
- **Hands-off publishing:** Validated changes commit to Git and redeploy automatically on Vercel.

## Built with

Next.js, React, TypeScript, Tailwind CSS, Node.js, and Vercel.

## Run locally

```bash
pnpm install
pnpm dev
```
