// Small pure formatting/number helpers shared by the dashboard renderer,
// its chart renderers, and its component renderers. No dependencies — this
// is the leaf module the other dashboard-* files import from.

/**
 * Round `n` up to the nearest "nice" multiplier times a power of 10. We use a
 * fairly granular set of multipliers so the chart top sits just above the
 * tallest bar (e.g. raw max 51M → 60M, not 100M) while still yielding clean
 * quarter-point tick labels.
 */
export function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(n)));
  const d = n / pow;
  const steps = [1, 1.5, 2, 3, 4, 5, 6, 8, 10];
  const nice = steps.find((s) => d <= s) ?? 10;
  return nice * pow;
}

/**
 * Pull a 3-letter month name out of a "YYYY-MM-DD" day key. Used by the
 * year-view x-axis, where we want "Apr"/"May"/... instead of MM-DD.
 * Reading from the key string keeps us out of any TZ re-parsing — the
 * key was canonicalized when the bucket was built.
 */
export function monthShortFromKey(key: string): string {
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const m = parseInt(key.slice(5, 7), 10);
  return MONTHS[m - 1] ?? "";
}

/** Short human-readable number for axis labels. 1_234_567 → "1.2M". */
export function formatCompact(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(n));
}

// Very small HTML escaper. We never insert user content outside of text
// nodes or attribute values, so this handles both.
export function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * "/home/mann/token-count/packages/cli" → ".../packages/cli" when the path
 * is deep, ".../token-count" when it's just under $HOME. We keep the last
 * two segments if they exist, because "packages/cli" is more meaningful
 * than just "cli". Non-path-looking keys are returned unchanged.
 */
export function shortenPath(p: string): string {
  if (!p.includes("/")) return p;
  const parts = p.split("/").filter((s) => s.length > 0);
  if (parts.length === 0) return p;
  const last = parts[parts.length - 1]!;
  // If the immediate parent is "packages" (or similar scoping dir), include
  // it so e.g. "packages/cli" vs "packages/core" stays distinguishable.
  if (parts.length >= 2 && parts[parts.length - 2] === "packages") {
    return `.../${parts[parts.length - 2]}/${last}`;
  }
  return `.../${last}`;
}
