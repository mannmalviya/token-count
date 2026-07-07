# Token Count

**Live [Claude Code](https://claude.com/claude-code) token usage in the status bar + a dashboard.** All data stays on your machine.

## Setup

Install the extension. Click the **Token Count icon** on the left activity bar — the sidebar opens with a one-time setup screen:

> **Set Up Token Count**

Click it and the extension will:

1. Drop a small Node script at `~/.token-count/bin/hook.js`.
2. Register it as a Stop hook in `~/.claude/settings.json`, so Claude Code runs it after every assistant turn.
3. Import token counts from your existing transcripts under `~/.claude/projects/`.

That's it — every Claude Code session from now on records automatically, in any terminal or VSCode window. The sidebar then switches to your live stat cards, and you can open the full dashboard from any status-bar item or via **Token Count: Show Dashboard** in the command palette.

You can also run setup from the command palette at any time: **Token Count: Set Up Hook**.

> **Requires Node.js 18+ on your `PATH`.** Claude Code itself needs Node, so this is almost always already true. The extension checks during setup and shows a clear error if `node` is missing.

A separate CLI (`token-count`) with the same data is available at the [project repository](https://github.com/mannmalviya/token-count) if you want terminal access to the same stats.

## What you get

- **Left status bar** — `◆ 12.4k today`, always visible. Click to open the dashboard.
- **Right status bar** — same number with a rich hover tooltip: today / last-7-days / all-time totals, message counts, and top model. Toggle off via `tokenCount.rightStatusBar.enabled`.
- **Activity-bar sidebar** — pinned stat cards (today tokens, today messages, current project totals) with a `+ Add stat` tile to pin 7-day / all-time / sessions / msgs-per-day / top-model.
- **Dashboard** — open via the command palette (**Token Count: Show Dashboard**) or by clicking any status-bar item:
  - Summary cards: today, last 7 days, all-time.
  - Time-series chart with a timeframe dropdown (week / month / year / all-time), independent model and project filters, and three chart styles: **heatmap** (GitHub-style calendar), **bars**, **line**.
  - Tokens vs. Messages metric toggle.
  - Sortable, clickable "By model" and "By project" tables — clicking a row filters the chart above.
  - Project breakdown donut with hover-pop wedges.

## Settings

- **`tokenCount.rightStatusBar.enabled`** *(default `true`)* — show/hide the right status bar item with the rich tooltip.
- **`tokenCount.useLocalTimezone`** *(default `true`)* — bucket per-day stats at your machine's local midnight. Turn off to use UTC midnight (matches `token-count stats --utc`). Affects the dashboard, sidebar cards, and tooltips. Applies immediately — no reload.

## Privacy

Everything is local. The extension reads `~/.token-count/usage.jsonl` and never makes a network call. Cost figures (when shown) are computed from a hard-coded snapshot of published Anthropic rates.

## Issues / source

<https://github.com/mannmalviya/token-count>
