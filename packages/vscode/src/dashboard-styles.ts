// The dashboard webview's stylesheet, extracted verbatim from the inline
// <style> block in dashboard.ts. Static string (no interpolation) — the
// renderer drops it between <style> and </style>.

export const DASHBOARD_CSS = `  /* Claude-Code-inspired orange palette. Defined once up top so every
     chart / toggle / highlight reads from the same accent. --tc-accent is
     the terracotta that matches Claude Code's branded orange; the
     -strong / -soft variants are pre-computed lighter / darker tints so
     hover and area-fill effects don't need runtime color math. */
  :root {
    --tc-accent: #D97757;
    --tc-accent-strong: #C26240;
    --tc-accent-soft: rgba(217, 119, 87, 0.15);
    /* Heatmap palette: 0 = no activity (faint neutral so the grid is
       still visible on both light and dark themes); 1-4 = increasing
       intensities of the Claude orange. We use rgba on the same hex so
       all four steps share a hue and just differ in opacity. */
    --tc-heatmap-0: rgba(127, 127, 127, 0.14);
    --tc-heatmap-1: rgba(217, 119, 87, 0.30);
    --tc-heatmap-2: rgba(217, 119, 87, 0.55);
    --tc-heatmap-3: rgba(217, 119, 87, 0.80);
    --tc-heatmap-4: #D97757;
  }
  body {
    font-family: var(--vscode-font-family);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 24px;
    line-height: 1.5;
  }
  h1, h2 { font-weight: 500; margin-top: 24px; }
  h1 { display: flex; align-items: center; gap: 10px; }
  .totals { display: flex; gap: 32px; margin: 16px 0 32px; flex-wrap: wrap; }
  .totals .card {
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-editorWidget-border);
    padding: 16px 20px;
    border-radius: 6px;
    min-width: 140px;
  }
  /* Clickable summary cards. The whole card is the click target so a
     subtle hover highlight + cursor: pointer makes the affordance
     discoverable without adding visual noise. */
  .totals .card.clickable { cursor: pointer; transition: background 0.12s, border-color 0.12s; }
  .totals .card.clickable:hover {
    background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.04));
    border-color: var(--tc-accent);
  }
  /* Show the focus outline only for keyboard focus (Tab/Enter/Space)
     so mouse clicks don't leave a sticky border after the toggle.
     :focus-visible is the standard knob for this. Orange ring keeps
     the dashboard's accent palette consistent. */
  .totals .card.clickable:focus { outline: none; }
  .totals .card.clickable:focus-visible {
    outline: 1px solid var(--tc-accent);
    outline-offset: -1px;
  }
  /* Metric toggle: the parent .totals carries data-metric="tokens" or
     "messages" and we hide whichever <span> is the inactive metric. The
     two spans live side-by-side in the markup so swapping is a pure CSS
     visibility change — no innerText rewriting needed. */
  .totals[data-metric="tokens"] .metric-messages { display: none; }
  .totals[data-metric="messages"] .metric-tokens { display: none; }
  /* Compact / full number swap. Each value is rendered both ways
     ("43,971,619" + "44M"); the full version is visible by default,
     the compact one shows on hover. Lets the user glance for a magnitude
     without losing the exact figure in the default view. */
  .totals .card .num-compact { display: none; }
  .totals .card.clickable:hover .num-full { display: none; }
  .totals .card.clickable:hover .num-compact { display: inline; }
  .card .label { font-size: 12px; opacity: 0.7; }
  .card .value { font-size: 24px; margin-top: 4px; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; }
  th, td {
    text-align: left;
    padding: 6px 12px;
    border-bottom: 1px solid var(--vscode-editorWidget-border);
    border-right: 1px solid var(--vscode-editorWidget-border);
  }
  th:last-child, td:last-child { border-right: none; }
  tr.clickable { cursor: pointer; }
  tr.clickable:hover td { background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.04)); }
  th { font-weight: 500; opacity: 0.8; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  /* Sortable column headers. Clicking toggles sort direction; the little
     caret beside the label shows which column is currently active and which
     way it's sorted. We keep a baseline faint caret on inactive columns so
     the UI signals "this is clickable" on hover. */
  table.sortable th[data-sort-col] {
    cursor: pointer;
    user-select: none;
  }
  table.sortable th[data-sort-col]:hover {
    background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.04));
  }
  table.sortable th .sort-indicator {
    display: inline-block;
    margin-left: 4px;
    opacity: 0.35;
    font-size: 10px;
    min-width: 8px;
  }
  table.sortable th.sort-active .sort-indicator {
    opacity: 1;
  }
  .empty { opacity: 0.6; margin: 32px 0; }
  svg .bar { fill: var(--tc-accent); }
  svg .bar:hover { fill: var(--tc-accent-strong); }
  svg .line {
    fill: none;
    stroke: var(--tc-accent);
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  svg .area { fill: var(--tc-accent); fill-opacity: 0.18; }
  svg circle.bar { stroke: var(--vscode-editor-background); stroke-width: 1.5; }
  svg .axis { stroke: var(--vscode-editorWidget-border); }
  svg .grid {
    stroke: var(--vscode-editorWidget-border);
    stroke-opacity: 0.4;
    stroke-dasharray: 2 3;
  }
  svg text { fill: var(--vscode-foreground); font-size: 10px; }

  /* Heatmap (GitHub-style calendar grid).
     The fill is set inline per-cell via the SVG fill attribute pointing
     at one of these CSS variables, so the cell's intensity bucket is
     purely a CSS concern (themes can retint without touching the
     renderer). Bucket 0 (no activity) is a faint neutral so empty cells
     still read as a grid; buckets 1-4 are increasing strengths of the
     Claude orange. */
  svg .heatmap-cell {
    stroke: transparent;
    stroke-width: 1;
    transition: filter 0.1s, stroke 0.1s;
  }
  svg .heatmap-cell:hover {
    filter: brightness(1.15);
    stroke: var(--vscode-foreground);
  }
  svg .hm-label {
    fill: var(--vscode-foreground);
    font-size: 10px;
    opacity: 0.6;
  }
  /* Multi-year heatmap stack. Each year is a wrapper with a heading
     above the SVG; spacing between wrappers separates the year-grids. */
  .hm-year {
    margin-top: 16px;
  }
  .hm-year:first-child {
    margin-top: 0;
  }
  .hm-year-label {
    font-size: 13px;
    font-weight: 500;
    margin-bottom: 4px;
    opacity: 0.85;
  }

  /* Custom hover tooltip. Positioned with inline JS so it tracks the mouse.
     Kept hidden by default; shown when the .visible class is set. */
  #chart-tooltip {
    position: fixed;
    pointer-events: none;
    background: var(--vscode-editorHoverWidget-background, #252526);
    color: var(--vscode-editorHoverWidget-foreground, #ccc);
    border: 1px solid var(--vscode-editorHoverWidget-border, #454545);
    padding: 6px 10px;
    border-radius: 4px;
    font-size: 12px;
    white-space: nowrap;
    z-index: 10;
    opacity: 0;
    transition: opacity 0.08s;
  }
  #chart-tooltip.visible { opacity: 1; }
  #chart-tooltip .date { opacity: 0.75; font-size: 11px; }
  #chart-tooltip .tokens { font-variant-numeric: tabular-nums; margin-top: 2px; }

  /* Timeframe dropdown above the chart. Uses VSCode's dropdown theme vars
     so it blends with the active color scheme.

     Layout note: .range-select is a flex row with flex-wrap: wrap and a
     row/column gap. When the panel gets too narrow for all the controls
     to fit on one line, items spill onto a second row with the same
     vertical breathing room (the row-gap, 8px) as the horizontal spacing
     between controls (the column-gap, 16px). Without this, the wrapped
     controls would just butt up against the row above with only
     line-height spacing and look cramped. */
  .range-select {
    margin: 12px 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  /* Each label+select pair is wrapped in a .range-control span so the
     label can't wrap away from its <select> when the row breaks. The
     span is the flex item; the label/select inside it stay inline. */
  .range-control { display: inline-flex; align-items: center; gap: 6px; }
  .range-control label { white-space: nowrap; }
  /* Custom dropdown built to replace the native <select>. We own the
     popup, so the hover highlight uses the Claude orange instead of
     Chromium's blue and we get consistent styling across platforms. */
  .dropdown { position: relative; display: inline-block; min-width: 110px; }
  .dropdown-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-editorWidget-border));
    padding: 4px 8px;
    border-radius: 4px;
    font-family: inherit;
    font-size: 12px;
    cursor: pointer;
    text-align: left;
  }
  .dropdown-trigger:hover { border-color: var(--tc-accent); }
  .dropdown-trigger:focus { outline: none; }
  .dropdown-trigger:focus-visible {
    outline: 1px solid var(--tc-accent);
    outline-offset: -1px;
  }
  .dropdown-chevron { font-size: 10px; opacity: 0.7; }
  .dropdown-menu {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    min-width: 100%;
    max-height: 280px;
    overflow-y: auto;
    background: var(--vscode-dropdown-listBackground, var(--vscode-dropdown-background));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-editorWidget-border));
    border-radius: 4px;
    list-style: none;
    margin: 0;
    padding: 4px 0;
    z-index: 100;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  }
  .dropdown-menu[hidden] { display: none; }
  .dropdown-menu li {
    padding: 5px 12px;
    cursor: pointer;
    font-size: 12px;
    color: var(--vscode-foreground);
    white-space: nowrap;
    user-select: none;
  }
  /* Hover and the keyboard-active row both light up in Claude orange. */
  .dropdown-menu li:hover,
  .dropdown-menu li.kbd-active {
    background: var(--tc-accent);
    color: #ffffff;
  }
  /* The currently-selected row gets a soft tint when not hovered, so
     users can see at a glance which value is chosen. */
  .dropdown-menu li[aria-selected="true"] {
    background: var(--tc-accent-soft);
  }
  .dropdown-menu li[aria-selected="true"]:hover,
  .dropdown-menu li[aria-selected="true"].kbd-active {
    background: var(--tc-accent);
  }
  .chart-panel.hidden { display: none; }
  /* Empty-state placeholder when the user picks an unused (model × project)
     combination. We don't pre-render panels for empty intersections so the
     normal "all panels hidden" state would otherwise look broken; this
     gives the user a clear, actionable message. */
  .chart-empty {
    padding: 32px 16px;
    text-align: center;
    opacity: 0.7;
    background: var(--vscode-editorWidget-background);
    border: 1px dashed var(--vscode-editorWidget-border);
    border-radius: 6px;
    margin: 12px 0;
  }
  .chart-empty.hidden { display: none; }

  /* Segmented toggle for chart type. Two buttons rendered side-by-side with
     shared borders so they read as one control; the active one fills with
     the VSCode button color. */
  .toggle-group {
    display: inline-flex;
    vertical-align: middle;
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-editorWidget-border));
    border-radius: 4px;
    overflow: hidden;
  }
  .toggle-btn {
    background: var(--vscode-dropdown-background);
    color: var(--vscode-dropdown-foreground);
    border: none;
    padding: 4px 12px;
    font-family: inherit;
    font-size: 12px;
    cursor: pointer;
    line-height: 1.4;
  }
  .toggle-btn + .toggle-btn {
    border-left: 1px solid var(--vscode-dropdown-border, var(--vscode-editorWidget-border));
  }
  .toggle-btn:hover:not(.active) {
    background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.04));
  }
  .toggle-btn.active {
    background: var(--tc-accent);
    color: #ffffff;
  }
  /* Outline only on keyboard focus, not on click. Orange to match the
     active state and the dropdown focus ring. */
  .toggle-btn:focus { outline: none; }
  .toggle-btn:focus-visible { outline: 1px solid var(--tc-accent); outline-offset: -1px; }

  /* Project pie chart: SVG on the left, color-matched legend on the right.
     Wraps on narrow windows so the legend slides under the pie. */
  .pie-panel.hidden { display: none; }
  .pie-chart {
    display: flex;
    gap: 24px;
    align-items: center;
    margin: 12px 0 24px;
    padding: 16px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-editorWidget-border);
    border-radius: 6px;
    flex-wrap: wrap;
  }
  .pie-chart svg { flex-shrink: 0; }
  .pie-chart .slice {
    stroke: var(--vscode-editor-background);
    stroke-width: 2;
    cursor: pointer;
    transition: transform 0.18s ease-out, opacity 0.1s, filter 0.15s, stroke-width 0.15s;
  }
  /* Hover-explode: slide the wedge outward along its precomputed angle
     bisector. --ex/--ey are set inline per-wedge in renderProjectPie.
     Fallback to 0 so the single-slice donut (which doesn't set them) stays
     put on hover. */
  .pie-chart .slice:hover {
    transform: translate(var(--ex, 0px), var(--ey, 0px));
    filter: brightness(1.08);
  }
  /* Applied by JS when the user clicks a project row — also explodes the
     wedge (same --ex/--ey vector) plus brightens + drop-shadows it so the
     selection stands out whether or not the pointer is hovering. The
     drop-shadow tint picks up the Claude orange so the highlight reads as
     "selected" against the multicolor pie. */
  .pie-chart .slice.highlighted {
    transform: translate(var(--ex, 0px), var(--ey, 0px));
    filter: brightness(1.12) drop-shadow(0 0 5px rgba(217, 119, 87, 0.55));
  }
  /* Donut center label: big total + compact unit beneath. pointer-events
     off so the text doesn't eat hover events on wedge edges behind it. */
  .pie-chart .donut-total {
    font-size: 24px;
    font-weight: 600;
    fill: var(--vscode-foreground);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .pie-chart .donut-unit {
    font-size: 10px;
    fill: var(--vscode-foreground);
    opacity: 0.6;
    text-transform: uppercase;
    letter-spacing: 1px;
    pointer-events: none;
  }
  /* Legend uses CSS grid with auto-fit so the number of columns adapts to
     the dashboard width: narrow pane → 1 column, wide → 3-4. Each cell is
     at least 260px so names + numbers fit without clipping. Inside a cell
     the name and value sit next to each other (no margin-left:auto push)
     so there's no dead space between them. */
  .pie-legend {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 4px 24px;
    flex: 1;
    min-width: 260px;
  }
  .pie-legend li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    line-height: 1.6;
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid transparent;
    transition: background 0.1s, border-color 0.15s;
  }
  /* Clickable legend rows — cursor + subtle hover tint so users discover
     that the legend is interactive. "Other" stays non-clickable (no class)
     since it's an aggregate of many projects. */
  .pie-legend li.clickable { cursor: pointer; }
  .pie-legend li.clickable:hover {
    background: var(--vscode-list-hoverBackground, rgba(255, 255, 255, 0.04));
  }
  /* Applied by JS when a project is selected (via legend, slice, or the
     filter dropdown). Tinted with the Claude accent so it matches the
     wedge drop-shadow on the pie — the two highlights read as one thing. */
  .pie-legend li.highlighted {
    background: var(--tc-accent-soft);
    border-color: var(--tc-accent);
  }
  .pie-legend .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .pie-legend .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 200px;
  }
  .pie-legend .val {
    opacity: 0.7;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* Compact stats row — one line of label/value pairs above the chart. */
  .stats {
    display: flex;
    gap: 28px;
    flex-wrap: wrap;
    margin: 8px 0 24px;
    padding: 12px 16px;
    background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-editorWidget-border);
    border-radius: 6px;
  }
  .stats .stat { display: flex; flex-direction: column; }
  .stats .stat .label { font-size: 11px; opacity: 0.7; text-transform: uppercase; letter-spacing: 0.5px; }
  .stats .stat .value { font-size: 16px; font-variant-numeric: tabular-nums; margin-top: 2px; }

  /* Live-dot next to the heading. Signals that the dashboard auto-refreshes
     when usage.jsonl changes (the extension watches the file). Tinted with
     the Claude orange so it ties into the rest of the palette. */
  .live-dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--tc-accent);
    animation: tc-pulse 1.6s ease-in-out infinite;
  }
  @keyframes tc-pulse {
    0%   { box-shadow: 0 0 0 0 rgba(217, 119, 87, 0.7); }
    70%  { box-shadow: 0 0 0 8px rgba(217, 119, 87, 0); }
    100% { box-shadow: 0 0 0 0 rgba(217, 119, 87, 0); }
  }`;
