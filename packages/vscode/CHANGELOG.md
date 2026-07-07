# Changelog

## 0.1.0 — 2026-04-28

Initial public release.

- **Works out of the box** — open the sidebar (Token Count icon in the activity bar) on first install for a one-time setup screen with a single **Set Up Token Count** button. The extension drops a self-contained Stop hook (`~/.token-count/bin/hook.js`), registers it in `~/.claude/settings.json`, and backfills from existing Claude Code transcripts. No CLI install required. Re-runnable via the `Token Count: Set Up Hook` command.
- Live "today's tokens" status bar item; click to open the dashboard.
- Optional second status bar item with a rich hover tooltip (today / 7-day / all-time totals, message counts, top model). Toggle via `tokenCount.rightStatusBar.enabled`.
- Activity-bar sidebar with customizable stat cards (today tokens/messages, current project tokens/messages, plus a `+` to pin 7-day / all-time / sessions / msgs-per-day / top-model tiles).
- Dashboard webview: summary cards, time-series chart with heatmap / bars / line modes, tokens-vs-messages metric toggle, model and project filters, sortable per-model and per-project tables, project breakdown donut.
- Local-timezone day bucketing by default; toggle off via `tokenCount.useLocalTimezone` to match `token-count stats --utc`.
