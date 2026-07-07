// Small HTML fragment renderers for the dashboard: the summary cards, the
// stat row, the custom dropdown, the sortable group table, plus the error
// and loading screens. Split out of dashboard.ts for readability.

import { type Summary, type TotalsBlock } from "@token-count/core";
import {
  formatNumber,
  formatCompact,
  escape,
  shortenPath,
} from "./dashboard-format.js";

/**
 * One summary card. Renders both the token total and the message count;
 * a CSS class on the parent `.totals` flips which set is visible. The
 * card itself doesn't know which metric is "active" — that's owned by
 * the click handler in the page-level script.
 *
 * Each value is also rendered twice: the full format (`43,971,619`) and
 * a compact form (`44M`). CSS swaps to the compact form on hover so the
 * user can quickly eyeball orders of magnitude without losing the
 * exact number in the default view.
 */
export function totalCard(label: string, t: TotalsBlock, messages: number): string {
  const tokensFull = formatNumber(t.total_tokens);
  const tokensCompact = formatCompact(t.total_tokens);
  const msgsFull = formatNumber(messages);
  const msgsCompact = formatCompact(messages);
  return `<div class="card clickable" role="button" tabindex="0" aria-label="${escape(label)} — click to toggle tokens / messages">
    <div class="label">${escape(label)}</div>
    <div class="value">
      <span class="metric-tokens">
        <span class="num-full">${tokensFull}</span>
        <span class="num-compact">${tokensCompact}</span>
      </span>
      <span class="metric-messages">
        <span class="num-full">${msgsFull}</span>
        <span class="num-compact">${msgsCompact}</span>
      </span>
    </div>
    <div class="label">
      <span class="metric-tokens">tokens</span>
      <span class="metric-messages">messages</span>
    </div>
  </div>`;
}

// One label/value pair in the compact stats row. `tooltip` is optional — when
// provided, it's surfaced via the native `title` attribute so hovering shows
// the explanation. No JS needed; browsers render this as a tooltip.
export function statItem(label: string, value: string, tooltip?: string): string {
  const titleAttr = tooltip ? ` title="${escape(tooltip)}"` : "";
  const cursor = tooltip ? ' style="cursor: help;"' : "";
  return `<div class="stat"${titleAttr}${cursor}><div class="label">${escape(label)}</div><div class="value">${escape(value)}</div></div>`;
}

/**
 * Render a custom dropdown to replace a native <select>. The native one
 * was leaking Chromium's blue hover highlight in the popup — that's
 * partly browser/OS-controlled and not reliably overridable with CSS,
 * so this builds the dropdown from plain elements where we own every
 * pixel.
 *
 * The trigger is a real <button> so it's keyboard-focusable for free.
 * The popup is a <ul role="listbox"> with <li role="option"> rows.
 *
 * The init JS (added separately, in the page-level script block)
 * defines a `value` getter/setter on the root element so the rest of
 * the dashboard's code (`rangeSel.value`, `modelSel.value = ALL`, etc.)
 * keeps working unchanged. A "change" event is dispatched whenever the
 * user clicks an option, mirroring native <select> semantics.
 */
export function dropdown(
  id: string,
  ariaLabel: string,
  items: { value: string; label: string; title?: string }[],
  defaultValue: string,
): string {
  const defaultItem = items.find((i) => i.value === defaultValue) ?? items[0]!;
  const optionsHtml = items
    .map((i) => {
      const titleAttr = i.title ? ` title="${escape(i.title)}"` : "";
      const selected = i.value === defaultValue ? "true" : "false";
      return `<li role="option" data-value="${escape(i.value)}" aria-selected="${selected}"${titleAttr}>${escape(i.label)}</li>`;
    })
    .join("");
  return `<div class="dropdown" id="${id}" data-value="${escape(defaultValue)}" aria-label="${escape(ariaLabel)}">
    <button type="button" class="dropdown-trigger" aria-haspopup="listbox" aria-expanded="false">
      <span class="dropdown-label">${escape(defaultItem.label)}</span>
      <span class="dropdown-chevron" aria-hidden="true">▾</span>
    </button>
    <ul class="dropdown-menu" role="listbox" hidden>${optionsHtml}</ul>
  </div>`;
}

export function renderGroupTable(
  keyHeader: string,
  s: Summary,
  // When provided, each row becomes clickable: clicking it sets the value of
  // the <select> with matching id ("model" or "project") and re-renders the
  // chart. Project clicks additionally highlight the matching pie slice.
  selectOnClick?: "model" | "project",
  // When true, the key column displays only the last path segment prefixed
  // with ".../", and the full path shows up in a tooltip. Handy for the
  // project table where "/home/mann/..." eats horizontal space.
  shortenPaths?: boolean,
  // Optional map of key → user-message count. When supplied, a "Messages"
  // column is inserted between the key and the token columns.
  messageCounts?: Map<string, number>,
): string {
  if (s.groups.length === 0) {
    return `<p class="empty">No data.</p>`;
  }
  const showMessages = messageCounts !== undefined;

  // Pre-sort rows by Total descending so the table ships in the most
  // interesting order on first paint. The sort-indicator and <table>
  // data attributes below reflect this initial state, so a user's first
  // click on "Total" flips it to ascending (instead of re-descending).
  const sortedGroups = [...s.groups].sort(
    (a, b) => b.totals.total_tokens - a.totals.total_tokens,
  );

  // Every <td> carries data-sort-value so the sort JS can order rows by raw
  // numeric/string values without re-parsing the rendered text (which would
  // break once we format numbers as "1,234,567"). Strings sort with
  // localeCompare; numbers sort numerically.
  const rows = sortedGroups
    .map((g) => {
      const rowAttr = selectOnClick
        ? ` class="clickable" data-select-${selectOnClick}="${escape(g.key)}"`
        : "";
      const keyDisplay = shortenPaths ? shortenPath(g.key) : g.key;
      const keyCell = shortenPaths
        ? `<td title="${escape(g.key)}" data-sort-value="${escape(keyDisplay.toLowerCase())}">${escape(keyDisplay)}</td>`
        : `<td data-sort-value="${escape(g.key.toLowerCase())}">${escape(g.key)}</td>`;
      const msgCount = messageCounts?.get(g.key) ?? 0;
      const msgCell = showMessages
        ? `<td class="num" data-sort-value="${msgCount}">${formatNumber(msgCount)}</td>`
        : "";
      return `<tr${rowAttr}>
        ${keyCell}
        ${msgCell}
        <td class="num" data-sort-value="${g.totals.input_tokens}">${formatNumber(g.totals.input_tokens)}</td>
        <td class="num" data-sort-value="${g.totals.output_tokens}">${formatNumber(g.totals.output_tokens)}</td>
        <td class="num" data-sort-value="${g.totals.cache_creation_input_tokens}">${formatNumber(g.totals.cache_creation_input_tokens)}</td>
        <td class="num" data-sort-value="${g.totals.cache_read_input_tokens}">${formatNumber(g.totals.cache_read_input_tokens)}</td>
        <td class="num" data-sort-value="${g.totals.total_tokens}">${formatNumber(g.totals.total_tokens)}</td>
      </tr>`;
    })
    .join("");

  // Headers use data-sort-col (column index as a string) + data-sort-type so
  // the JS knows which column to sort and how. The .sort-indicator span is
  // toggled between "", " ▼", " ▲" by JS to show the active direction.
  // Index 0 is always the key column; when showMessages is true, index 1 is
  // Messages and everything else shifts down by one.
  let colIdx = 0;
  const keyTh = `<th data-sort-col="${colIdx++}" data-sort-type="string">${escape(keyHeader)}<span class="sort-indicator"></span></th>`;
  const msgTh = showMessages
    ? `<th class="num" data-sort-col="${colIdx++}" data-sort-type="number">Messages<span class="sort-indicator"></span></th>`
    : "";
  const inputTh = `<th class="num" data-sort-col="${colIdx++}" data-sort-type="number">Input<span class="sort-indicator"></span></th>`;
  const outputTh = `<th class="num" data-sort-col="${colIdx++}" data-sort-type="number">Output<span class="sort-indicator"></span></th>`;
  const cacheCreateTh = `<th class="num" data-sort-col="${colIdx++}" data-sort-type="number">Cache create<span class="sort-indicator"></span></th>`;
  const cacheReadTh = `<th class="num" data-sort-col="${colIdx++}" data-sort-type="number">Cache read<span class="sort-indicator"></span></th>`;
  const totalColIdx = colIdx;
  const totalTh = `<th class="num sort-active" data-sort-col="${colIdx++}" data-sort-type="number">Total<span class="sort-indicator">▼</span></th>`;

  return `<table class="sortable" data-sort-col="${totalColIdx}" data-sort-dir="desc">
    <thead>
      <tr>
        ${keyTh}
        ${msgTh}
        ${inputTh}
        ${outputTh}
        ${cacheCreateTh}
        ${cacheReadTh}
        ${totalTh}
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

export function renderError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return `<html><body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 24px;">
    <h2>Token Count: error reading usage.jsonl</h2>
    <pre>${escape(msg)}</pre>
  </body></html>`;
}

/**
 * Loading screen shown briefly on a cache miss while we read the data
 * files and rebuild the HTML. Each render picks a random tagline so
 * users who open the dashboard often see a little variety. Pure static
 * HTML — no JS — so it paints as soon as the webview receives it.
 */
export function renderLoading(): string {
  // Short, on-brand quips. Keep them cheeky and self-aware about what
  // the tool is actually doing under the hood. Roughly 6-8 words each
  // so they fit on one line in a narrow webview.
  const quotes = [
    "Counting your tokens, one cache read at a time…",
    "Tallying turns and tokens…",
    "Reading transcripts so you don't have to…",
    "Drawing little orange squares…",
    "Bucketing days at local midnight…",
    "Following the prompt cache trail…",
    "Where did all those tokens go?",
    "Translating turns into numbers…",
    "Re-counting your conversations with Claude…",
    "Summing input, output, and cache reads…",
    "Looking up every cwd you've worked in…",
  ];
  const quote = quotes[Math.floor(Math.random() * quotes.length)]!;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Token Count</title>
<style>
  /* Centered, full-viewport loader. The three orange dots pulse on a
     stagger so the animation reads as motion, not flicker. The accent
     hex is hard-coded here (rather than via the --tc-accent variable
     used elsewhere) because this loading screen is its own self-
     contained HTML doc — it doesn't share the main dashboard's :root
     custom properties. */
  body {
    font-family: var(--vscode-font-family);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    margin: 0;
    height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 24px;
  }
  .loading-dots { display: flex; gap: 10px; }
  .loading-dots span {
    width: 12px;
    height: 12px;
    background: #D97757;
    border-radius: 50%;
    display: inline-block;
    animation: tc-pulse 1.4s infinite ease-in-out both;
  }
  /* Negative delays so the first dot is already mid-pulse when the
     animation starts, instead of all three sitting still at t=0. */
  .loading-dots span:nth-child(1) { animation-delay: -0.32s; }
  .loading-dots span:nth-child(2) { animation-delay: -0.16s; }
  .loading-dots span:nth-child(3) { animation-delay:  0s;   }
  @keyframes tc-pulse {
    0%, 80%, 100% { transform: scale(0.65); opacity: 0.35; }
    40%           { transform: scale(1);    opacity: 1;    }
  }
  .quote {
    font-size: 13px;
    font-style: italic;
    opacity: 0.7;
    max-width: 360px;
    text-align: center;
    padding: 0 16px;
  }
</style>
</head>
<body>
  <div class="loading-dots" aria-label="Loading">
    <span></span><span></span><span></span>
  </div>
  <div class="quote">${escape(quote)}</div>
</body>
</html>`;
}
