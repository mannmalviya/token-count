// Inline-SVG chart renderers for the dashboard: bar, line, GitHub-style
// heatmap, and a donut pie. Each returns an HTML/SVG string. Split out of
// dashboard.ts so the chart geometry is readable on its own.

import { dayKey, weekday, monthOf } from "@token-count/core";
import {
  niceCeil,
  formatNumber,
  formatCompact,
  monthShortFromKey,
  escape,
  shortenPath,
} from "./dashboard-format.js";

/**
 * Render an inline-SVG bar chart of per-bucket values. `bucketDays` controls
 * how many consecutive days each bar covers — 1 for daily, 7 for weekly, etc.
 * We walk the full window (not just days with data) so the chart doesn't lie
 * about "quiet days" by skipping them. `unit` is appended to the per-bar
 * tooltip label (e.g. "tokens", "msgs").
 */
export function renderBarChart(
  byDay: Map<string, number>,
  startMs: number,
  endMs: number,
  bucketDays: number = 1,
  unit: string = "tokens",
  localTime: boolean = false,
): string {
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Each `day` here is actually a bucket — one bar on the chart. When
  // bucketDays === 1 it's literally one day; when it's 7 it's a week's sum.
  // We keep the variable name `days` to minimize downstream churn; the
  // `label` field is what the tooltip displays.
  const days: { key: string; label: string; value: number }[] = [];
  for (let bstart = startMs; bstart <= endMs; bstart += bucketDays * DAY_MS) {
    const bend = Math.min(bstart + (bucketDays - 1) * DAY_MS, endMs);
    let total = 0;
    for (let d = bstart; d <= bend; d += DAY_MS) {
      // Day keys honor localTime so the lookup hits the same key
      // summarize() produced for byDay.
      const key = dayKey(d, localTime);
      total += byDay.get(key) ?? 0;
    }
    const startKey = dayKey(bstart, localTime);
    const endKey = dayKey(bend, localTime);
    const label = bucketDays === 1 ? startKey : `${startKey} to ${endKey}`;
    days.push({ key: startKey, label, value: total });
  }

  const width = 900;
  const height = 180;
  const padding = { top: 10, right: 10, bottom: 30, left: 60 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;
  const rawMax = Math.max(1, ...days.map((d) => d.value)); // avoid divide-by-zero
  // Round the axis top up to a "nice" number (1/2/5 × 10^n) so tick values
  // like 250k / 500k / 750k / 1M look clean instead of weird fractions.
  const max = niceCeil(rawMax);
  const barW = chartW / days.length;

  // Bar width math: we leave a 1px gap between bars when there's room, but
  // for dense views (e.g. 365 bars in 900px) we shrink the gap so bars don't
  // vanish. Clamped to a minimum of 0.5px so every day is still visible.
  const gap = Math.min(1, barW * 0.2);
  const innerW = Math.max(0.5, barW - gap);

  // Each bar carries data-* attributes so the JS tooltip can read the date
  // and pre-formatted value (e.g. "1,234 tokens") without re-parsing the SVG.
  const bars = days
    .map((d, i) => {
      const h = (d.value / max) * chartH;
      const x = padding.left + i * barW;
      const y = padding.top + (chartH - h);
      return `<rect class="bar" x="${x + gap / 2}" y="${y}" width="${innerW}" height="${h}" data-date="${escape(d.label)}" data-value="${formatNumber(d.value)} ${escape(unit)}"></rect>`;
    })
    .join("");

  // X-axis labels. For short windows (week, month) we label each bar with
  // its weekday (Mon, Tue, ...). For longer windows that would just repeat
  // endlessly, so we fall back to MM-DD with a stride that keeps labels
  // ~60px apart and always pin the first + last day.
  // Weekday rendering: when localTime is on we parse the YYYY-MM-DD as a
  // local-midnight Date (no Z suffix); when off we parse as UTC and force
  // the formatter to UTC. The result is the weekday name corresponding
  // to the bucket's start in the chosen timezone.
  const weekdayOf = (key: string) => {
    if (localTime) {
      const [y, m, d] = key.split("-").map(Number);
      return new Date(y!, m! - 1, d!).toLocaleDateString("en-US", {
        weekday: "short",
      });
    }
    return new Date(key + "T00:00:00Z").toLocaleDateString("en-US", {
      weekday: "short",
      timeZone: "UTC",
    });
  };
  const xLabel = (i: number, text: string) => {
    const d = days[i];
    if (!d) return "";
    const x = padding.left + i * barW + barW / 2;
    return `<text x="${x}" y="${height - 10}" text-anchor="middle">${escape(text)}</text>`;
  };

  let labels = "";
  if (bucketDays === 1 && days.length <= 31) {
    // One weekday label per day (only meaningful for daily buckets).
    labels = days.map((d, i) => xLabel(i, weekdayOf(d.key))).join("");
  } else if (bucketDays > 1) {
    // Multi-day buckets (today only the "Past year" view, which uses
    // weekly buckets). Label each month boundary with the month name.
    // Two-pass approach: (1) collect every month-start index, (2) drop
    // labels that would overlap a neighbor. The overlap case fires
    // when the year window starts late in a month — "Apr" lands on
    // bucket 0, "May" on bucket 1, only ~one bar-width apart, and the
    // text needs ~3 bar-widths to not collide.
    const candidates: number[] = [];
    let lastMonth = "";
    for (let i = 0; i < days.length; i += 1) {
      const month = days[i]!.key.slice(5, 7);
      if (month !== lastMonth) {
        lastMonth = month;
        candidates.push(i);
      }
    }
    const filtered: number[] = [];
    const minBucketSpacing = Math.max(2, Math.ceil(28 / barW));
    for (const i of candidates) {
      if (
        filtered.length > 0 &&
        i - filtered[filtered.length - 1]! < minBucketSpacing
      ) {
        // Drop the earlier label (replace with the later one) so the
        // partial leading-month doesn't squish against its neighbor.
        filtered.pop();
      }
      filtered.push(i);
    }
    labels = filtered
      .map((i) => xLabel(i, monthShortFromKey(days[i]!.key)))
      .join("");
  } else {
    // Daily buckets, > 31 days (e.g. "All time" with lots of history).
    // Pick a stride so labels sit ~60px apart; always include first + last.
    const stride = Math.max(1, Math.ceil(60 / barW));
    const indices = new Set<number>();
    for (let i = 0; i < days.length; i += stride) indices.add(i);
    indices.add(days.length - 1);
    labels = Array.from(indices)
      .map((i) => xLabel(i, days[i]!.key.slice(5)))
      .join("");
  }

  // Y-axis: 5 evenly-spaced ticks from 0 → max. Each tick gets a faint
  // horizontal gridline across the chart + a compact label like "1.2M".
  const tickCount = 4; // 5 values: 0, max/4, max/2, 3max/4, max
  const yTicks: string[] = [];
  const gridLines: string[] = [];
  for (let i = 0; i <= tickCount; i += 1) {
    const frac = i / tickCount;
    const value = max * frac;
    const y = padding.top + chartH * (1 - frac);
    yTicks.push(
      `<text x="${padding.left - 8}" y="${y + 3}" text-anchor="end">${escape(formatCompact(value))}</text>`,
    );
    if (i > 0) {
      gridLines.push(
        `<line class="grid" x1="${padding.left}" y1="${y}" x2="${padding.left + chartW}" y2="${y}" />`,
      );
    }
  }
  const yLabel = yTicks.join("");
  const grid = gridLines.join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}">
    ${grid}
    <line class="axis" x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + chartH}" />
    <line class="axis" x1="${padding.left}" y1="${padding.top + chartH}" x2="${padding.left + chartW}" y2="${padding.top + chartH}" />
    ${bars}
    ${labels}
    ${yLabel}
  </svg>`;
}

/**
 * Line-chart variant of `renderBarChart`. Same axes / grid / labels, but
 * instead of rectangles we draw a polyline connecting each bucket's value,
 * a faint area fill underneath, and a circle at every point so the existing
 * hover-tooltip code has a hit target per bucket.
 */
export function renderLineChart(
  byDay: Map<string, number>,
  startMs: number,
  endMs: number,
  bucketDays: number = 1,
  unit: string = "tokens",
  localTime: boolean = false,
): string {
  const DAY_MS = 24 * 60 * 60 * 1000;

  const days: { key: string; label: string; value: number }[] = [];
  for (let bstart = startMs; bstart <= endMs; bstart += bucketDays * DAY_MS) {
    const bend = Math.min(bstart + (bucketDays - 1) * DAY_MS, endMs);
    let total = 0;
    for (let d = bstart; d <= bend; d += DAY_MS) {
      const key = dayKey(d, localTime);
      total += byDay.get(key) ?? 0;
    }
    const startKey = dayKey(bstart, localTime);
    const endKey = dayKey(bend, localTime);
    const label = bucketDays === 1 ? startKey : `${startKey} to ${endKey}`;
    days.push({ key: startKey, label, value: total });
  }

  const width = 900;
  const height = 180;
  const padding = { top: 10, right: 10, bottom: 30, left: 60 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;
  const rawMax = Math.max(1, ...days.map((d) => d.value));
  const max = niceCeil(rawMax);

  // Evenly space points across the chart width. With N buckets we place them
  // at column centers (i + 0.5) so the line visually aligns with where the
  // matching bar would sit in the bar-chart view.
  const colW = days.length > 0 ? chartW / days.length : chartW;
  const points = days.map((d, i) => {
    const x = padding.left + (i + 0.5) * colW;
    const y = padding.top + chartH * (1 - d.value / max);
    return { x, y, d };
  });

  const linePath = points.map((p) => `${p.x},${p.y}`).join(" ");
  // Area polygon: same path but closed along the x-axis so fill sits under
  // the line. Only draw when we have at least one point.
  const areaPath =
    points.length > 0
      ? `${points[0]!.x},${padding.top + chartH} ${linePath} ${points[points.length - 1]!.x},${padding.top + chartH}`
      : "";

  // Circle radius scales down when there are lots of points so 365 weekly
  // buckets don't overlap into a blob. Clamped so small views still have a
  // visible dot.
  const dotR = Math.max(1.5, Math.min(3.5, colW * 0.3));
  const dots = points
    .map(
      (p) =>
        `<circle class="bar" cx="${p.x}" cy="${p.y}" r="${dotR}" data-date="${escape(p.d.label)}" data-value="${formatNumber(p.d.value)} ${escape(unit)}"></circle>`,
    )
    .join("");

  // X-axis labels mirror renderBarChart exactly so swapping chart types
  // doesn't shift the x-axis reading of the data.
  const weekdayOf = (key: string) => {
    if (localTime) {
      const [y, m, d] = key.split("-").map(Number);
      return new Date(y!, m! - 1, d!).toLocaleDateString("en-US", {
        weekday: "short",
      });
    }
    return new Date(key + "T00:00:00Z").toLocaleDateString("en-US", {
      weekday: "short",
      timeZone: "UTC",
    });
  };
  const xLabel = (i: number, text: string) => {
    if (!days[i]) return "";
    const x = padding.left + (i + 0.5) * colW;
    return `<text x="${x}" y="${height - 10}" text-anchor="middle">${escape(text)}</text>`;
  };
  let labels = "";
  if (bucketDays === 1 && days.length <= 31) {
    labels = days.map((d, i) => xLabel(i, weekdayOf(d.key))).join("");
  } else if (bucketDays > 1) {
    // Year view (weekly buckets): one label per month boundary, using
    // the month's short name. Mirrors renderBarChart so swapping chart
    // types keeps the same x-axis scheme — including the overlap
    // filter that drops a partial leading-month label when it would
    // squish against its neighbor.
    const candidates: number[] = [];
    let lastMonth = "";
    for (let i = 0; i < days.length; i += 1) {
      const month = days[i]!.key.slice(5, 7);
      if (month !== lastMonth) {
        lastMonth = month;
        candidates.push(i);
      }
    }
    const filtered: number[] = [];
    const minBucketSpacing = Math.max(2, Math.ceil(28 / colW));
    for (const i of candidates) {
      if (
        filtered.length > 0 &&
        i - filtered[filtered.length - 1]! < minBucketSpacing
      ) {
        filtered.pop();
      }
      filtered.push(i);
    }
    labels = filtered
      .map((i) => xLabel(i, monthShortFromKey(days[i]!.key)))
      .join("");
  } else {
    const stride = Math.max(1, Math.ceil(60 / colW));
    const indices = new Set<number>();
    for (let i = 0; i < days.length; i += stride) indices.add(i);
    indices.add(days.length - 1);
    labels = Array.from(indices)
      .map((i) => xLabel(i, days[i]!.key.slice(5)))
      .join("");
  }

  // Y-axis ticks + gridlines — identical to the bar chart so the two views
  // are visually interchangeable.
  const tickCount = 4;
  const yTicks: string[] = [];
  const gridLines: string[] = [];
  for (let i = 0; i <= tickCount; i += 1) {
    const frac = i / tickCount;
    const value = max * frac;
    const y = padding.top + chartH * (1 - frac);
    yTicks.push(
      `<text x="${padding.left - 8}" y="${y + 3}" text-anchor="end">${escape(formatCompact(value))}</text>`,
    );
    if (i > 0) {
      gridLines.push(
        `<line class="grid" x1="${padding.left}" y1="${y}" x2="${padding.left + chartW}" y2="${y}" />`,
      );
    }
  }

  const area = areaPath ? `<polygon class="area" points="${areaPath}" />` : "";
  const line = linePath ? `<polyline class="line" points="${linePath}" />` : "";

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}">
    ${gridLines.join("")}
    <line class="axis" x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + chartH}" />
    <line class="axis" x1="${padding.left}" y1="${padding.top + chartH}" x2="${padding.left + chartW}" y2="${padding.top + chartH}" />
    ${area}
    ${line}
    ${dots}
    ${labels}
    ${yTicks.join("")}
  </svg>`;
}

/**
 * GitHub-style calendar heatmap. Days are arranged in a grid where each
 * column is one ISO week and each row is a weekday (Sun..Sat top→bottom).
 * Each cell is tinted by how much activity (tokens or messages) happened
 * that day, on a 5-step scale of the Claude orange accent.
 *
 * This is a dispatcher: when the data window fits within roughly one
 * year (≤ 53 weeks), it renders one continuous grid. When it exceeds
 * that — e.g. "All time" for a user with 2+ years of history — it
 * matches GitHub's behavior and emits one fixed-size grid per calendar
 * year, stacked vertically with a year heading. Splitting prevents the
 * single-grid path from clamping cells below the 8px minimum and
 * overflowing the 900px viewBox at multi-year scales.
 *
 * Color bucketing uses a single global max across all years so a busy
 * day in one year reads visually heavier than a quiet day in another —
 * lets you compare years at a glance.
 *
 * Data shape: `byDay` is keyed by ISO date string ("YYYY-MM-DD"). We
 * look each day up directly; missing days fall back to 0 (the empty
 * bucket).
 */
export function renderHeatmap(
  byDay: Map<string, number>,
  startMs: number,
  endMs: number,
  unit: string = "tokens",
  localTime: boolean = false,
): string {
  const DAY_MS = 24 * 60 * 60 * 1000;

  // Dispatch: single grid vs multi-year stack. 371 days = 53 weeks +
  // change, which keeps "Past year" (365 days) on the single-grid path
  // even when the window crosses a Jan 1 boundary, while "All time"
  // with multi-year history goes through the splitter.
  const totalDays = (endMs - startMs) / DAY_MS;
  if (totalDays <= 371) {
    return renderHeatmapGrid(byDay, startMs, endMs, unit, localTime);
  }

  // Compute global dayMax once so all year-grids share a color scale.
  let globalMax = 0;
  for (const v of byDay.values()) if (v > globalMax) globalMax = v;

  // Walk calendar years from latest → earliest. Most-recent first puts
  // the year you most likely care about at the top, so users don't
  // scroll past old years to see today's activity.
  const firstYear = localTime
    ? new Date(startMs).getFullYear()
    : new Date(startMs).getUTCFullYear();
  const lastYear = localTime
    ? new Date(endMs).getFullYear()
    : new Date(endMs).getUTCFullYear();

  const sections: string[] = [];
  for (let y = lastYear; y >= firstYear; y -= 1) {
    // Calendar-year bounds, in the chosen timezone. The end-of-year
    // is Dec 31 23:59:59 so the last day's grid cell renders.
    const yearStart = localTime
      ? new Date(y, 0, 1).getTime()
      : Date.UTC(y, 0, 1);
    const yearEnd = localTime
      ? new Date(y, 11, 31, 23, 59, 59, 999).getTime()
      : Date.UTC(y, 11, 31, 23, 59, 59, 999);

    // Clamp to the actual data window. The first year may start
    // mid-year (user started using the tool then); the last year ends
    // at "today" rather than Dec 31 (no future cells, GitHub-style).
    const segStart = Math.max(yearStart, startMs);
    const segEnd = Math.min(yearEnd, endMs);

    const grid = renderHeatmapGrid(byDay, segStart, segEnd, unit, localTime, globalMax);
    sections.push(
      `<div class="hm-year"><div class="hm-year-label">${y}</div>${grid}</div>`,
    );
  }

  return sections.join("");
}

/**
 * Render one calendar grid. Used directly for windows ≤ 1 year, and as
 * the per-year building block for multi-year stacks. `dayMaxOverride`,
 * when set, replaces the locally-computed max so multiple grids in a
 * stack share a single color scale.
 */
export function renderHeatmapGrid(
  byDay: Map<string, number>,
  startMs: number,
  endMs: number,
  unit: string = "tokens",
  localTime: boolean = false,
  dayMaxOverride?: number,
): string {
  const DAY_MS = 24 * 60 * 60 * 1000;

  // The grid's first column is the ISO week containing startMs. We back
  // up to the prior Sunday so every column is a full 7-day stack — cells
  // before startMs are simply not drawn (gridStartMs..startMs is just
  // empty whitespace at the top of the first column). The "Sunday"
  // boundary respects localTime so when the user opts into local time,
  // the week starts on their local Sunday rather than UTC's.
  const startDow = weekday(startMs, localTime); // 0 = Sunday
  const gridStartMs = startMs - startDow * DAY_MS;

  // Number of week columns we need to cover the whole [startMs, endMs]
  // window. ceil because a partial week at the right edge still gets a
  // column (the remaining days render; the trailing future days don't).
  const totalDays = Math.floor((endMs - gridStartMs) / DAY_MS) + 1;
  const numWeeks = Math.max(1, Math.ceil(totalDays / 7));

  // Sizing. We aim to match the bar/line chart's ~900px wide footprint so
  // all three chart types feel like they belong to the same page. Cell
  // size scales with the number of weeks: short ranges (1 column) cap at
  // MAX_CELL so cells don't blow up to absurd sizes, and long ranges
  // (53+ columns for "all time" with years of data) shrink to MIN_CELL
  // before we stop shrinking.
  const width = 900;
  const padding = { top: 22, right: 10, bottom: 12, left: 32 };
  const gap = 2;
  const MAX_CELL = 16;
  const MIN_CELL = 8;
  const availW = width - padding.left - padding.right - (numWeeks - 1) * gap;
  const cellSize = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(availW / numWeeks)));
  const gridH = 7 * cellSize + 6 * gap;
  const height = padding.top + gridH + padding.bottom;

  // Color bucket for a day. Linear scale by max non-zero day so the
  // hottest day always lands in bucket 4 — this matches user intuition
  // ("darkest = highest"). Quantile-based bucketing would smooth out
  // outliers but lose the "this was your peak day" signal we want here.
  // When called from the multi-year splitter, dayMaxOverride forces the
  // same scale across every year-grid so a busy day in one year reads
  // heavier than a quiet day in another.
  let dayMax = dayMaxOverride ?? 0;
  if (dayMaxOverride === undefined) {
    for (const v of byDay.values()) if (v > dayMax) dayMax = v;
  }
  const fillFor = (v: number): string => {
    if (v <= 0 || dayMax === 0) return "var(--tc-heatmap-0)";
    const frac = v / dayMax;
    if (frac <= 0.25) return "var(--tc-heatmap-1)";
    if (frac <= 0.5) return "var(--tc-heatmap-2)";
    if (frac <= 0.75) return "var(--tc-heatmap-3)";
    return "var(--tc-heatmap-4)";
  };

  // Walk every day in [gridStartMs, endMs]. Days outside [startMs, endMs]
  // are skipped (so the grid leaves blank space at the top of the first
  // column for the partial leading week). Each cell carries data-date /
  // data-value attributes so the existing chart-tooltip handler picks
  // them up — same convention as bar rects and line dots.
  const cells: string[] = [];
  // Month-label candidates (one per month change). We collect them first
  // and emit them in a second pass so we can drop labels that would
  // overlap their neighbor — happens when the heatmap window starts
  // late in a month, leaving only ~1 column of that month visible
  // before the next one starts. Without filtering, "Apr" and "May" land
  // in adjacent columns and squish on top of each other.
  const labelCandidates: { x: number; name: string }[] = [];
  let lastMonth = -1;
  for (let week = 0; week < numWeeks; week += 1) {
    for (let dow = 0; dow < 7; dow += 1) {
      const dayMs = gridStartMs + (week * 7 + dow) * DAY_MS;
      if (dayMs < startMs || dayMs > endMs) continue;
      const d = new Date(dayMs);
      // Day key + month read use localTime so the heatmap aligns with
      // the rest of the dashboard's day buckets.
      const key = dayKey(dayMs, localTime);
      const val = byDay.get(key) ?? 0;
      const x = padding.left + week * (cellSize + gap);
      const y = padding.top + dow * (cellSize + gap);
      cells.push(
        `<rect class="heatmap-cell" x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2" ry="2" fill="${fillFor(val)}" data-date="${key}" data-value="${formatNumber(val)} ${escape(unit)}"></rect>`,
      );
      // Record a label candidate at the first cell of each new month
      // (anchored to whichever cell — Sunday or otherwise — is the
      // earliest visible day of the month). The dow !== 0 case matters
      // for the very first column when its Sunday is before startMs.
      const month = monthOf(dayMs, localTime);
      if (month !== lastMonth) {
        lastMonth = month;
        const monthName = d.toLocaleString("en-US", {
          month: "short",
          // No timeZone option in local mode → the formatter uses the
          // host's tz, matching the localTime month index above.
          ...(localTime ? {} : { timeZone: "UTC" }),
        });
        labelCandidates.push({ x, name: monthName });
      }
    }
  }

  // Filter overlapping labels. Walk left→right; if a candidate is too
  // close to the one we already kept, drop the *earlier* one (the new
  // one is later in the year and corresponds to a longer-visible month,
  // so it's the more useful label). 2 column-widths is enough room for
  // a 3-letter month name in the 10px label font.
  const minLabelSpacing = (cellSize + gap) * 2;
  const monthLabels: string[] = [];
  let lastX = -Infinity;
  for (const c of labelCandidates) {
    if (c.x - lastX < minLabelSpacing) {
      // Replace the previous label (drop the earlier one) so that when
      // months are squeezed together at the start, we keep the later
      // label and discard the partial leading-month one.
      if (monthLabels.length > 0) monthLabels.pop();
    }
    monthLabels.push(
      `<text class="hm-label" x="${c.x}" y="${padding.top - 8}">${escape(c.name)}</text>`,
    );
    lastX = c.x;
  }

  // Weekday labels on the left. We only label Mon/Wed/Fri (rows 1/3/5) —
  // labelling all seven crowds the gutter, and three labels is the
  // standard GitHub convention.
  const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weekdayLabels = [1, 3, 5]
    .map((dow) => {
      const y = padding.top + dow * (cellSize + gap) + cellSize - 2;
      return `<text class="hm-label" x="${padding.left - 6}" y="${y}" text-anchor="end">${weekdayNames[dow]}</text>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}">
    ${monthLabels.join("")}
    ${weekdayLabels}
    ${cells.join("")}
  </svg>`;
}

/**
 * Color palette used for pie-chart slices (and anywhere else we need N
 * distinct categorical colors). Anchored on Claude Code's terracotta so
 * the biggest slice matches the rest of the dashboard accent, with a set
 * of warm/analogous tones for the remaining wedges so the palette reads
 * as one family rather than a random rainbow.
 */
export const PIE_COLORS = [
  "#D97757", // tc-accent — Claude terracotta (biggest slice by default)
  "#E8B07A", // warm sand
  "#C26240", // deeper orange
  "#F2C894", // peach
  "#A8593F", // burnt sienna
  "#F4A07C", // coral
  "#8B4A33", // cocoa
  "#E8CBA7", // cream
  "#6DA3A8", // muted teal (cool contrast for long tails)
];

/**
 * Render a pie chart for projects with a color-matched legend. Each wedge
 * carries data-* attributes so the existing #chart-tooltip can show the
 * project path, raw value, and percentage on hover. `unit` is the metric
 * label ("tokens" or "msgs") appended to the tooltip and legend numbers.
 *
 * Edge cases: when only one item is non-zero we draw a full circle instead
 * of a path, because an SVG arc of exactly 360° collapses to a zero-length
 * segment. Zero-total data short-circuits to an empty-state message.
 */
export function renderProjectPie(
  items: [string, number][],
  unit: string,
): string {
  const total = items.reduce((s, [, v]) => s + v, 0);
  if (total === 0 || items.length === 0) {
    return `<p class="empty">No data.</p>`;
  }
  // Donut geometry: outer radius R and inner radius IR carve out a ring. The
  // hole in the middle is where we drop the total-tokens label. The explode
  // distance is how far a slice translates outward on hover / when the row
  // it corresponds to is highlighted; tuned so motion reads clearly without
  // the wedge detaching from the ring.
  const cx = 110;
  const cy = 110;
  const R = 100;
  const IR = 62;
  const EXPLODE = 8;
  const wedges: string[] = [];
  const legendItems: string[] = [];
  // Start at 12 o'clock and go clockwise (matches what most users expect
  // when reading a pie chart).
  let angle = -Math.PI / 2;
  for (let i = 0; i < items.length; i += 1) {
    const [key, value] = items[i]!;
    const color = PIE_COLORS[i % PIE_COLORS.length]!;
    const displayKey = key === "Other" ? "Other" : shortenPath(key);
    const pct = (value / total) * 100;
    const pctLabel = pct < 0.1 ? "<0.1%" : pct.toFixed(1) + "%";
    const valueLabel = `${formatNumber(value)} ${unit}`;
    // Tooltip shows the short display name (last path segment) — the full
    // path is still visible on the legend row's title attribute for anyone
    // who needs it. `data-key` carries the full path (or "Other") so outside
    // code can match slices by project without depending on display text.
    const labelAttr = escape(displayKey);
    const valueAttr = escape(`${valueLabel} · ${pctLabel}`);
    const keyAttr = escape(key);

    if (items.length === 1) {
      // Single slice: drawing a donut ring with path math is fiddly because
      // an arc from point P back to P collapses. Easiest trick is a circle
      // of radius (R+IR)/2 stroked with width (R-IR) — no fill. Inline
      // style is used so `stroke-width` beats the `.slice { stroke-width: 2 }`
      // rule (CSS > attributes in modern browsers).
      const midR = (R + IR) / 2;
      const strokeW = R - IR;
      wedges.push(
        `<circle class="slice" cx="${cx}" cy="${cy}" r="${midR}" fill="none" style="stroke: ${color}; stroke-width: ${strokeW}px;" data-key="${keyAttr}" data-label="${labelAttr}" data-value="${valueAttr}"></circle>`,
      );
    } else {
      // Donut-wedge path: outer arc forward, drop to inner radius, inner
      // arc back, close. Inner arc sweeps in the opposite direction (flag
      // "0") so the path encloses the ring segment rather than crossing
      // through the center.
      const frac = value / total;
      const a = frac * Math.PI * 2;
      const start = angle;
      const end = angle + a;
      const mid = start + a / 2;
      const x1o = cx + R * Math.cos(start);
      const y1o = cy + R * Math.sin(start);
      const x2o = cx + R * Math.cos(end);
      const y2o = cy + R * Math.sin(end);
      const x1i = cx + IR * Math.cos(start);
      const y1i = cy + IR * Math.sin(start);
      const x2i = cx + IR * Math.cos(end);
      const y2i = cy + IR * Math.sin(end);
      const largeArc = a > Math.PI ? 1 : 0;
      const d = `M${x1o.toFixed(3)},${y1o.toFixed(3)} A${R},${R} 0 ${largeArc} 1 ${x2o.toFixed(3)},${y2o.toFixed(3)} L${x2i.toFixed(3)},${y2i.toFixed(3)} A${IR},${IR} 0 ${largeArc} 0 ${x1i.toFixed(3)},${y1i.toFixed(3)} Z`;
      // Precompute the per-slice explode vector as CSS custom properties.
      // The CSS hover / .highlighted rule reads --ex/--ey and translates
      // the wedge along its angle bisector so it appears to pop outward.
      const tx = Math.cos(mid) * EXPLODE;
      const ty = Math.sin(mid) * EXPLODE;
      angle = end;
      wedges.push(
        `<path class="slice" d="${d}" fill="${color}" style="--ex: ${tx.toFixed(2)}px; --ey: ${ty.toFixed(2)}px;" data-key="${keyAttr}" data-label="${labelAttr}" data-value="${valueAttr}"></path>`,
      );
    }

    // Legend entries carry data-key so the click handler can match them to
    // the dropdown + pie slice using the same logic we use for slice clicks.
    // "Other" is an aggregate — not a real project — so we leave its li
    // without the clickable class (CSS keeps the default cursor on it).
    const legendClass = key === "Other" ? "" : " clickable";
    legendItems.push(
      `<li class="legend-item${legendClass}" data-key="${keyAttr}"><span class="swatch" style="background: ${color};"></span><span class="name" title="${escape(key)}">${escape(displayKey)}</span><span class="val">${formatNumber(value)} ${escape(unit)} · ${pctLabel}</span></li>`,
    );
  }

  // Center label — big compact total + unit. Sits in the donut hole with
  // pointer-events disabled so it doesn't block hover/click on the slices
  // behind it (visually there's nothing behind, but the text bounding box
  // extends over wedge edges on narrow slices at 12 o'clock).
  const centerText = `
    <text x="${cx}" y="${cy + 3}" text-anchor="middle" class="donut-total">${escape(formatCompact(total))}</text>
    <text x="${cx}" y="${cy + 20}" text-anchor="middle" class="donut-unit">${escape(unit)}</text>
  `;

  return `<div class="pie-chart">
    <svg viewBox="0 0 220 220" width="220" height="220">${wedges.join("")}${centerText}</svg>
    <ul class="pie-legend">${legendItems.join("")}</ul>
  </div>`;
}
