// Dashboard webview.
//
// A single WebviewPanel (VSCode's built-in HTML panel) showing:
//   - Big totals for today / this week / all time
//   - A day-by-day bar chart for the last 30 days (rendered as inline SVG —
//     no external charting library, no network, no CSP headaches)
//   - A breakdown by model and by project
//
// Only ONE panel can exist at a time; calling `show()` a second time just
// reveals the existing one.

import * as vscode from "vscode";
import * as fs from "node:fs";
import {
  dayKey,
  monthOf,
  promptsJsonlPath,
  readAllPrompts,
  readAllRecords,
  startOfDayMs,
  summarize,
  usageJsonlPath,
  weekday,
  type Summary,
  type TotalsBlock,
} from "@token-count/core";
import { useLocalTimezone } from "./format.js";
import { DASHBOARD_CSS } from "./dashboard-styles.js";
import { CLIENT_SCRIPT } from "./dashboard-client.js";
import {
  renderBarChart,
  renderLineChart,
  renderHeatmap,
  renderProjectPie,
} from "./dashboard-charts.js";
import {
  totalCard,
  statItem,
  dropdown,
  renderGroupTable,
  renderError,
  renderLoading,
} from "./dashboard-components.js";
import { escape, formatNumber, shortenPath } from "./dashboard-format.js";

// Module-level cache of the last rendered dashboard HTML. Survives panel
// close/reopen within the same VSCode session, so closing the dashboard
// and immediately reopening it is effectively free when nothing has
// changed since.
//
// Cache key components — any of these changing forces a rebuild:
//   - usageMtime / promptsMtime: a new record/prompt was appended.
//   - localTime: the user toggled `tokenCount.useLocalTimezone`, which
//     changes day boundaries everywhere.
//
// We deliberately don't track byte size or content hashes — mtime is
// sufficient because the data files are append-only (per CLAUDE.md);
// any new content guarantees a newer mtime.
interface DashboardCache {
  html: string;
  usageMtime: number;
  promptsMtime: number;
  localTime: boolean;
}
let dashboardCache: DashboardCache | undefined;

/**
 * Modification time of a file in ms, or 0 if the file doesn't exist
 * yet. Returning 0 (rather than throwing) lets the cache key be stable
 * for fresh installs that haven't yet written usage.jsonl.
 */
function mtimeMs(p: string): number {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

export class DashboardPanel {
  // Static singleton — we don't want multiple dashboard panels fighting for
  // the same data.
  private static current: DashboardPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  // True until the panel has shown its first real (non-loading) frame.
  // Used to gate the loading animation: we always show it on the first
  // paint of a new panel (covers "open after close", which is the case
  // the user noticed was missing the loader), but skip it for reveals
  // of an already-painted panel and for file-watcher refreshes — those
  // already have visible content and a loader flash would just disrupt
  // the user's view.
  private firstPaint = true;

  private constructor(panel: vscode.WebviewPanel) {
    this.panel = panel;
    this.refresh();

    // When the user closes the panel, drop our singleton reference.
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  /** Open the panel (or bring it forward if it's already open). */
  static show(): void {
    if (DashboardPanel.current) {
      DashboardPanel.current.panel.reveal();
      DashboardPanel.current.refresh();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "tokenCountDashboard",
      "Token Count",
      vscode.ViewColumn.Active,
      {
        // We run a tiny inline <script> to toggle between chart timeframes
        // (week / month / year / all). Everything rendered is static HTML we
        // escape ourselves, so no external code ever runs here.
        enableScripts: true,
        retainContextWhenHidden: true,
      },
    );
    DashboardPanel.current = new DashboardPanel(panel);
  }

  /**
   * Re-render the HTML from the current usage.jsonl. Called by extension.ts
   * whenever the file changes (via FileSystemWatcher), and on every panel
   * open / reveal.
   *
   * Two paths through this function:
   *
   * 1. **First paint of a new panel** (firstPaint === true). The webview
   *    is empty, so we always show the loading animation first — even
   *    on a cache hit — and hold it for a minimum display time so the
   *    animation is actually visible. Then we swap in the real HTML.
   *    This covers both "open for the first time" and "close + reopen".
   *
   * 2. **Subsequent refreshes** (firstPaint === false): file-watcher
   *    updates and reveals of an already-painted panel. The webview
   *    already has visible content — flashing the loader here would
   *    disrupt the user's view. We swap in the new HTML directly.
   *
   * Uses a module-level cache keyed on file mtimes + the localTime
   * setting — if nothing has changed since the last render, we reuse
   * the cached HTML string and skip the rebuild work entirely. The
   * cache survives panel close/reopen within the same VSCode session.
   */
  refresh(): void {
    try {
      const usageMtime = mtimeMs(usageJsonlPath());
      const promptsMtime = mtimeMs(promptsJsonlPath());
      const localTime = useLocalTimezone();

      // Build (or reuse) the real HTML. Cheap on cache hits.
      const buildReal = (): string => {
        if (
          dashboardCache &&
          dashboardCache.usageMtime === usageMtime &&
          dashboardCache.promptsMtime === promptsMtime &&
          dashboardCache.localTime === localTime
        ) {
          return dashboardCache.html;
        }
        const records = readAllRecords();
        const prompts = readAllPrompts();
        const html = renderHtml(records, prompts);
        dashboardCache = { html, usageMtime, promptsMtime, localTime };
        return html;
      };

      if (!this.firstPaint) {
        // Path 2: panel already showing real content. Just swap.
        this.panel.webview.html = buildReal();
        return;
      }

      // Path 1: new panel. Show loader, then swap to real after a
      // minimum display time so the user actually sees the animation
      // even when the build is fast (cache hit ≈ 0ms, cold ≈ 100ms).
      // 600ms gives the orange dots roughly half a pulse cycle and is
      // long enough to register the quote without feeling slow.
      this.panel.webview.html = renderLoading();
      this.firstPaint = false;
      const startTs = Date.now();
      const MIN_LOADING_MS = 600;

      // Defer the heavy work to setImmediate so the webview has a tick
      // to actually paint the loading frame before we lock the event
      // loop building the dashboard HTML.
      setImmediate(() => {
        if (DashboardPanel.current !== this) return;
        let html: string;
        try {
          html = buildReal();
        } catch (err) {
          html = renderError(err);
        }
        const elapsed = Date.now() - startTs;
        const remaining = Math.max(0, MIN_LOADING_MS - elapsed);
        setTimeout(() => {
          if (DashboardPanel.current !== this) return;
          try {
            this.panel.webview.html = html;
          } catch {
            /* webview disposed mid-build — nothing to do. */
          }
        }, remaining);
      });
    } catch (err) {
      try {
        this.panel.webview.html = renderError(err);
      } catch {
        /* webview disposed — nothing to do. */
      }
    }
  }

  /** Called when the panel is closed. */
  dispose(): void {
    DashboardPanel.current = undefined;
    this.panel.dispose();
    for (const d of this.disposables) d.dispose();
  }

  /** extension.ts calls this so the dashboard can refresh when usage.jsonl updates. */
  static refreshIfOpen(): void {
    DashboardPanel.current?.refresh();
  }
}

// ---------------------------------------------------------------------------
// HTML rendering.
//
// Plain strings, no templating library. We escape any user-controlled values
// (model names, project paths) before interpolating.
// ---------------------------------------------------------------------------

function renderHtml(
  allRecords: Parameters<typeof summarize>[0],
  prompts: ReturnType<typeof readAllPrompts>,
): string {
  // Drop "<synthetic>" turns — Claude Code writes those locally when a real
  // API response didn't land (interrupts, network errors, etc.). They carry
  // zero/negligible usage and would otherwise pollute the model breakdown.
  const records = allRecords.filter((r) => r.model !== "<synthetic>");

  const DAY_MS = 24 * 60 * 60 * 1000;

  // Read the user's `tokenCount.useLocalTimezone` setting once. Threaded
  // through every summarize() call below and into the chart renderers so
  // day boundaries, x-axis labels, and the heatmap grid all agree.
  const localTime = useLocalTimezone();

  // "Today" = midnight in the chosen timezone, expressed as ms. We keep
  // the variable name `startOfTodayUTC` for legacy reasons (lots of math
  // below references it); when localTime is true, it's actually local
  // midnight, not UTC. Renaming would churn ~30 lines for no gain.
  const startOfTodayUTC = startOfDayMs(Date.now(), localTime);

  // --- Totals shown in the summary cards (unchanged). ---------------------
  const sevenDaysAgo = startOfTodayUTC - 6 * DAY_MS;
  const today = summarize(records, {
    groupBy: "day",
    since: new Date(startOfTodayUTC),
    localTime,
  });
  const week = summarize(records, {
    groupBy: "day",
    since: new Date(sevenDaysAgo),
    localTime,
  });
  const allTime = summarize(records, { groupBy: "day", localTime });
  const byModel = summarize(records, { groupBy: "model" });
  const byProject = summarize(records, { groupBy: "project" });

  // Per-card prompt counts. Same windows as the token totals above so
  // the cards can toggle between tokens and messages without recomputing
  // anything client-side.
  const promptsToday = prompts.filter(
    (p) => Date.parse(p.ts) >= startOfTodayUTC,
  ).length;
  const promptsWeek = prompts.filter(
    (p) => Date.parse(p.ts) >= sevenDaysAgo,
  ).length;
  const promptsAllTime = prompts.length;

  // --- Prompt counts per model / project. ---------------------------------
  // Prompts record session_id and cwd but not model. We approximate
  // "messages to model X" by: for each session, pick the model with the
  // most assistant turns in that session, then attribute every prompt in
  // that session to that model. This matches the common case where a
  // session sticks to one model; mixed-model sessions only misattribute
  // the minority-model prompts.
  const tallyBySession = new Map<string, Map<string, number>>();
  for (const r of records) {
    let tally = tallyBySession.get(r.session_id);
    if (!tally) {
      tally = new Map();
      tallyBySession.set(r.session_id, tally);
    }
    tally.set(r.model, (tally.get(r.model) ?? 0) + 1);
  }
  const primaryModelBySession = new Map<string, string>();
  for (const [sid, tally] of tallyBySession) {
    let top = "";
    let topCount = -1;
    for (const [model, count] of tally) {
      if (count > topCount) {
        top = model;
        topCount = count;
      }
    }
    primaryModelBySession.set(sid, top);
  }
  const messagesByModel = new Map<string, number>();
  const messagesByProject = new Map<string, number>();
  for (const p of prompts) {
    const model = primaryModelBySession.get(p.session_id);
    if (model) {
      messagesByModel.set(model, (messagesByModel.get(model) ?? 0) + 1);
    }
    messagesByProject.set(p.cwd, (messagesByProject.get(p.cwd) ?? 0) + 1);
  }

  // --- Pre-grouped record/prompt indexes. ---------------------------------
  // The dashboard renders a panel for every (range × model × project ×
  // chart × metric) combination. Without indexes, each panel re-scans the
  // full records array twice (once per filter), which becomes the
  // dominant cost when the cross-product is hundreds of panels deep. The
  // maps below let buildPanel pick a record/prompt subset in O(1)
  // instead of O(N).
  //
  // The intersection key uses "\x1f" (ASCII unit separator) as a
  // delimiter so it can't ever collide with a real model name or path.
  const SEP = "\x1f";
  const recordsByModel = new Map<string, typeof records>();
  const recordsByProject = new Map<string, typeof records>();
  const recordsByModelProject = new Map<string, typeof records>();
  for (const rec of records) {
    let arr = recordsByModel.get(rec.model);
    if (!arr) { arr = []; recordsByModel.set(rec.model, arr); }
    arr.push(rec);

    arr = recordsByProject.get(rec.cwd);
    if (!arr) { arr = []; recordsByProject.set(rec.cwd, arr); }
    arr.push(rec);

    const xKey = rec.model + SEP + rec.cwd;
    arr = recordsByModelProject.get(xKey);
    if (!arr) { arr = []; recordsByModelProject.set(xKey, arr); }
    arr.push(rec);
  }
  // Same idea for prompts. Prompts don't carry a model field, so the
  // model-aware indexes use primaryModelBySession to attribute each
  // prompt to a model — same heuristic as messagesByModel above.
  const promptsByProject = new Map<string, typeof prompts>();
  const promptsByModel = new Map<string, typeof prompts>();
  const promptsByModelProject = new Map<string, typeof prompts>();
  for (const p of prompts) {
    let arr = promptsByProject.get(p.cwd);
    if (!arr) { arr = []; promptsByProject.set(p.cwd, arr); }
    arr.push(p);

    const m = primaryModelBySession.get(p.session_id);
    if (m) {
      arr = promptsByModel.get(m);
      if (!arr) { arr = []; promptsByModel.set(m, arr); }
      arr.push(p);

      const xKey = m + SEP + p.cwd;
      arr = promptsByModelProject.get(xKey);
      if (!arr) { arr = []; promptsByModelProject.set(xKey, arr); }
      arr.push(p);
    }
  }
  // Set of (model, project) pairs that actually have data — used to
  // skip empty intersection panels in the cross-product loop. Both
  // records and prompts contribute, so a project with zero token records
  // but a few prompts (e.g. interrupted sessions) still gets a panel.
  const nonEmptyIntersections = new Set<string>();
  for (const k of recordsByModelProject.keys()) nonEmptyIntersections.add(k);
  for (const k of promptsByModelProject.keys()) nonEmptyIntersections.add(k);

  // --- Headline counts. ---------------------------------------------------
  // "API calls" = one per assistant response in the transcript. Each tool-use
  // round trip is its own response, so this number is much bigger than the
  // number of times you actually typed something.
  // "User messages" = one per unique prompt_id across prompts.jsonl. This
  // matches the "messages" number Claude Code's /insights reports.
  const userMessages = prompts.length;
  const sessions = new Set(records.map((r) => r.session_id)).size;
  const projects = new Set(records.map((r) => r.cwd)).size;
  const models = new Set(records.map((r) => r.model)).size;
  const activeDays = allTime.groups.length; // groups are bucketed by day
  const firstDay = activeDays > 0 ? allTime.groups[0]!.key : "—";
  // Average user messages per active day. Rounded to one decimal.
  const msgsPerDay = activeDays > 0 ? userMessages / activeDays : 0;

  // --- Chart timeframes. --------------------------------------------------
  // Each entry becomes one button + one hidden chart panel. We render all
  // four up front and toggle visibility in the browser, which means
  // switching timeframes has no round-trip to the extension host.
  //
  // "all" starts at the earliest recorded day so the chart spans exactly
  // the user's history. If there are no records we fall back to today
  // (produces an empty bar).
  const earliestMs = records.length
    ? Math.min(...records.map((r) => Date.parse(r.ts)))
    : startOfTodayUTC;
  // Snap to the start of the earliest day in the chosen timezone, so
  // chart x-axes line up cleanly with the rest of the day buckets.
  const earliestDayUTC = startOfDayMs(earliestMs, localTime);
  // `bucketDays` is how many consecutive days each bar represents. The past
  // year view rolls up to weekly bars so the chart doesn't become a dense
  // 365-bar wall; shorter views stay daily.
  const ranges: {
    id: string;
    label: string;
    startMs: number;
    bucketDays: number;
  }[] = [
    { id: "week", label: "Past week", startMs: startOfTodayUTC - 6 * DAY_MS, bucketDays: 1 },
    { id: "month", label: "Past month", startMs: startOfTodayUTC - 29 * DAY_MS, bucketDays: 1 },
    { id: "year", label: "Past year", startMs: startOfTodayUTC - 364 * DAY_MS, bucketDays: 7 },
    { id: "all", label: "All time", startMs: earliestDayUTC, bucketDays: 1 },
  ];

  // Default selection: past year. The heatmap is the default chart and
  // it's most informative at the year-at-a-glance scale; matching the
  // dropdown to that gives the best first impression on open.
  const defaultId = "year";

  const rangeOptions: { value: string; label: string }[] = ranges
    .map((r) => ({ value: r.id, label: r.label }));

  // --- Model selector. ----------------------------------------------------
  // Sentinel value "__all__" means "don't filter by model". We use a reserved
  // string instead of an empty one so it's impossible to collide with a real
  // model name like `claude-opus-4-7`.
  const ALL_MODELS = "__all__";
  const modelList = Array.from(new Set(records.map((r) => r.model))).sort();
  const modelOptions: { value: string; label: string }[] = [
    { value: ALL_MODELS, label: "All models" },
    ...modelList.map((m) => ({ value: m, label: m })),
  ];

  // Chart-type toggle. "bars" is the historical default; "line" draws a
  // connected line with an area fill and hover dots on each data point;
  // "heatmap" is a GitHub-style calendar grid (weeks-as-columns, days as
  // rows) tinted in the Claude orange palette. Rendered as a segmented
  // control, not a dropdown, so the active mode is visible at a glance
  // and switching is one click.
  const chartTypes = ["heatmap", "bars", "line"] as const;
  const defaultChart: (typeof chartTypes)[number] = "heatmap";
  // Display label per chart type. `as const` plus the `Record` type pin the
  // map's keys to exactly the chartTypes tuple, so TS will flag us if we
  // ever add a new chart type and forget to give it a button label.
  const chartLabels: Record<(typeof chartTypes)[number], string> = {
    bars: "Bars",
    line: "Line",
    heatmap: "Heatmap",
  };
  const chartToggle = chartTypes
    .map(
      (c) =>
        `<button type="button" class="toggle-btn${c === defaultChart ? " active" : ""}" data-chart="${c}">${chartLabels[c]}</button>`,
    )
    .join("");

  // Metric toggle — tokens (historical default) vs. user-message counts.
  // Messages are attributed to models via each session's primary model, the
  // same heuristic used by the by-model table further down the page.
  const metrics = ["tokens", "messages"] as const;
  const defaultMetric: (typeof metrics)[number] = "tokens";
  const metricToggle = metrics
    .map(
      (m) =>
        `<button type="button" class="toggle-btn${m === defaultMetric ? " active" : ""}" data-metric="${m}">${m === "tokens" ? "Tokens" : "Messages"}</button>`,
    )
    .join("");
  // Second copy of the same toggle, with its own id, used to drive the
  // project pie chart below. Kept separate so flipping one doesn't affect
  // the other — the line/bar chart lives up top with its own filters.
  const pieMetricToggle = metrics
    .map(
      (m) =>
        `<button type="button" class="toggle-btn${m === defaultMetric ? " active" : ""}" data-metric="${m}">${m === "tokens" ? "Tokens" : "Messages"}</button>`,
    )
    .join("");

  // Project pie data. Sorted descending, top 8 kept as-is and the tail is
  // rolled up into an "Other" wedge so the chart stays readable no matter
  // how many projects you've touched.
  const PIE_TOP_N = 8;
  const topNWithOther = (pairs: [string, number][]): [string, number][] => {
    const sorted = [...pairs].sort((a, b) => b[1] - a[1]);
    if (sorted.length <= PIE_TOP_N) return sorted.filter(([, v]) => v > 0);
    const top = sorted.slice(0, PIE_TOP_N);
    const rest = sorted.slice(PIE_TOP_N);
    const otherSum = rest.reduce((s, [, v]) => s + v, 0);
    if (otherSum > 0) top.push(["Other", otherSum]);
    return top.filter(([, v]) => v > 0);
  };
  const pieTokens = topNWithOther(
    byProject.groups.map((g): [string, number] => [g.key, g.totals.total_tokens]),
  );
  const pieMessages = topNWithOther(
    Array.from(messagesByProject.entries()),
  );

  // Project filter. Mirrors the model filter: a dropdown with an "All"
  // sentinel plus every distinct cwd we've seen. We pre-render every
  // (model × project) combination — including both filters set at once
  // — so a user can ask "Opus usage in token-count" and get the
  // intersection rather than having one filter reset the other. Empty
  // intersections render as a chart with no bars (not a special "empty"
  // state) so the axes are still in the expected position.
  const ALL_PROJECTS = "__all__";
  const projectList = Array.from(new Set(records.map((r) => r.cwd))).sort();
  // Project labels show the shortened path but each option carries the
  // full path as a `title` (rendered via the `<li>` title attribute) so
  // hovering surfaces the absolute cwd for disambiguation.
  const projectOptions: { value: string; label: string; title?: string }[] = [
    { value: ALL_PROJECTS, label: "All projects" },
    ...projectList.map((p) => ({
      value: p,
      label: shortenPath(p),
      title: p,
    })),
  ];

  // Helper that builds a single chart panel. Factored out so we can emit two
  // families of panels (per-model and per-project) without duplicating the
  // byDay + svg logic.
  const modelKeys = [ALL_MODELS, ...modelList];

  const buildPanel = (
    r: (typeof ranges)[number],
    m: string,
    pk: string,
    c: (typeof chartTypes)[number],
    metric: (typeof metrics)[number],
  ): string => {
    // Tokens: sum total_tokens per day from filtered records. Messages:
    // count prompts per day. We pick the right pre-built subset via the
    // record/prompt indexes (O(1)) instead of re-filtering the full
    // arrays per panel. Same data window for all chart types — driven
    // by the timeframe selector.
    let byDay: Map<string, number>;
    if (metric === "tokens") {
      let scope: typeof records;
      if (m === ALL_MODELS && pk === ALL_PROJECTS) {
        scope = records;
      } else if (m === ALL_MODELS) {
        scope = recordsByProject.get(pk) ?? [];
      } else if (pk === ALL_PROJECTS) {
        scope = recordsByModel.get(m) ?? [];
      } else {
        scope = recordsByModelProject.get(m + SEP + pk) ?? [];
      }
      const s = summarize(scope, {
        groupBy: "day",
        since: new Date(r.startMs),
        localTime,
      });
      byDay = new Map(s.groups.map((g) => [g.key, g.totals.total_tokens]));
    } else {
      // Pick the prompt subset the same way; then walk it once instead
      // of the full prompts array.
      let scope: typeof prompts;
      if (m === ALL_MODELS && pk === ALL_PROJECTS) {
        scope = prompts;
      } else if (m === ALL_MODELS) {
        scope = promptsByProject.get(pk) ?? [];
      } else if (pk === ALL_PROJECTS) {
        scope = promptsByModel.get(m) ?? [];
      } else {
        scope = promptsByModelProject.get(m + SEP + pk) ?? [];
      }
      byDay = new Map();
      for (const p of scope) {
        const ts = Date.parse(p.ts);
        if (ts < r.startMs) continue;
        // dayKey honors localTime so message-day buckets line up with the
        // token-day buckets summarize() produces above.
        const day = dayKey(ts, localTime);
        byDay.set(day, (byDay.get(day) ?? 0) + 1);
      }
    }
    const unit = metric === "tokens" ? "tokens" : "msgs";
    const hidden =
      r.id === defaultId &&
      m === ALL_MODELS &&
      pk === ALL_PROJECTS &&
      c === defaultChart &&
      metric === defaultMetric
        ? ""
        : " hidden";
    // Dispatch on chart type. Bar + line use `bucketDays` (so the year
    // view rolls up into weekly bars). The heatmap is inherently a daily
    // grid — weekly buckets would defeat the point — so it ignores
    // bucketDays and walks the range one day at a time. All three share
    // the same r.startMs..startOfTodayUTC window so the timeframe
    // selector drives every chart type uniformly.
    let svg: string;
    if (c === "bars") {
      svg = renderBarChart(byDay, r.startMs, startOfTodayUTC, r.bucketDays, unit, localTime);
    } else if (c === "line") {
      svg = renderLineChart(byDay, r.startMs, startOfTodayUTC, r.bucketDays, unit, localTime);
    } else {
      svg = renderHeatmap(byDay, r.startMs, startOfTodayUTC, unit, localTime);
    }
    return `<div class="chart-panel${hidden}" data-range="${r.id}" data-model="${escape(m)}" data-project="${escape(pk)}" data-chart="${c}" data-metric="${metric}">${svg}</div>`;
  };

  // Pre-render panel combinations. The single-filter rows always emit:
  //   - (ALL × ALL):           1 baseline panel set
  //   - (specific × ALL):      one set per known model
  //   - (ALL × specific):      one set per known project
  // Specific × specific intersections only emit when the user actually
  // has data for that pair — the typical user has touched 5–10 of the
  // M*P possible combinations, so this skips the vast majority of empty
  // panels and keeps the DOM size proportional to real activity rather
  // than to the cross-product size.
  const projectKeys = [ALL_PROJECTS, ...projectList];
  const panelParts: string[] = [];
  for (const r of ranges) {
    for (const m of modelKeys) {
      for (const pk of projectKeys) {
        // Skip empty (specific model × specific project) intersections.
        // Single-filter rows always emit so the most common paths
        // through the UI never show a blank state.
        if (
          m !== ALL_MODELS &&
          pk !== ALL_PROJECTS &&
          !nonEmptyIntersections.has(m + SEP + pk)
        ) {
          continue;
        }
        for (const c of chartTypes) {
          for (const metric of metrics) {
            panelParts.push(buildPanel(r, m, pk, c, metric));
          }
        }
      }
    }
  }
  const panels = panelParts.join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>Token Count</title>
<style>
${DASHBOARD_CSS}
</style>
</head>
<body>
  <h1>Token Count<span class="live-dot" title="Live — auto-refreshes as you use Claude Code" aria-hidden="true"></span></h1>
  ${records.length === 0 ? `<p class="empty">No usage recorded yet. Start a Claude Code session — records show up here automatically.</p>` : ""}
  <div class="totals" id="totals" data-metric="tokens">
    ${totalCard("Today", today.totals, promptsToday)}
    ${totalCard("Last 7 days", week.totals, promptsWeek)}
    ${totalCard("All time", allTime.totals, promptsAllTime)}
  </div>

  <div class="stats">
    ${statItem("User messages", formatNumber(userMessages))}
    ${statItem("Msgs/day", msgsPerDay.toFixed(1))}
    ${statItem("Sessions", formatNumber(sessions))}
    ${statItem("Projects", formatNumber(projects))}
    ${statItem("Models", formatNumber(models))}
    ${statItem("Active days", formatNumber(activeDays))}
    ${statItem("First recorded", firstDay)}
  </div>

  <h2 id="tokens-per-day">Tokens per day</h2>
  <div class="range-select">
    <span class="range-control"><label for="range">Timeframe:</label>${dropdown("range", "Timeframe", rangeOptions, defaultId)}</span>
    <span class="range-control"><label for="model">Model:</label>${dropdown("model", "Model", modelOptions, ALL_MODELS)}</span>
    <span class="range-control"><label for="project">Project:</label>${dropdown("project", "Project", projectOptions, ALL_PROJECTS)}</span>
    <span class="toggle-group" role="group" aria-label="Chart type" id="chart-toggle">${chartToggle}</span>
    <span class="toggle-group" role="group" aria-label="Metric" id="metric-toggle">${metricToggle}</span>
  </div>
  ${panels}
  <!-- Fallback shown when the user's filter combination has no
       pre-rendered panel — i.e. they picked a (model × project) pair
       they've never used together. Stays hidden by default; the JS
       update() function flips it on whenever no chart-panel matches. -->
  <div id="chart-empty" class="chart-empty hidden">No data for this combination — try a different model or project.</div>
  <div id="chart-tooltip" role="tooltip" aria-hidden="true"></div>

  <h2 id="by-model">By model</h2>
  ${renderGroupTable("Model", byModel, "model", false, messagesByModel)}

  <h2 id="project-pie">Project breakdown</h2>
  <div class="range-select">
    <span class="toggle-group" role="group" aria-label="Metric" id="pie-metric-toggle">${pieMetricToggle}</span>
  </div>
  <div class="pie-panel" data-metric="tokens">${renderProjectPie(pieTokens, "tokens")}</div>
  <div class="pie-panel hidden" data-metric="messages">${renderProjectPie(pieMessages, "msgs")}</div>

  <h2>By project</h2>
  ${renderGroupTable("Project", byProject, "project", true, messagesByProject)}

  <script>
${CLIENT_SCRIPT}
  </script>
</body>
</html>`;
}
