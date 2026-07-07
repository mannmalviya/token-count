// Edits Claude Code's settings.json to register a Stop hook.
//
// Moved here from packages/cli/src/init.ts so the VSCode extension can
// install its own hook entry on first activation, without depending on
// the `token-count` CLI being on PATH.
//
// The function is idempotent: running twice with the same `hookCommand`
// leaves a single entry in the file. It also preserves any other hooks
// (Stop or otherwise) and any unrelated top-level keys (`permissions`,
// `env`, …) — we only touch `hooks.Stop`.
//
// Tests inject a fake `homeDir` and `cwd` so they never touch the real
// `~/.claude/settings.json`. See packages/core/tests/integration/
// claude-settings.test.ts.

import fs from "node:fs";
import path from "node:path";
import { tokenCountDir } from "./paths.js";

export type SettingsScope = "global" | "project";

export interface InstallStopHookOptions {
  /**
   * "global" writes to `<homeDir>/.claude/settings.json` (applies to every
   * Claude Code session). "project" writes to `<cwd>/.claude/settings.json`.
   */
  scope: SettingsScope;
  homeDir: string;
  cwd: string;
  /**
   * The full shell command Claude Code should invoke on Stop. We pass this
   * in rather than computing it here so callers (CLI vs. extension) can
   * provide whichever path makes sense for their install:
   *   - CLI:       `/abs/path/to/token-count.js hook`
   *   - Extension: `node /home/<user>/.token-count/bin/hook.js`
   */
  hookCommand: string;
}

export interface InstallStopHookResult {
  settingsPath: string;
  wasAlreadyInstalled: boolean;
}

/** Claude Code settings schema — we only care about the hooks subtree. */
interface ClaudeSettings {
  hooks?: {
    [event: string]: HookMatcher[] | undefined;
  };
  // Allow any other top-level keys (permissions, env, etc.) to pass through.
  [key: string]: unknown;
}

interface HookMatcher {
  matcher?: string;
  hooks: HookEntry[];
}

interface HookEntry {
  type: string;
  command?: string;
  [key: string]: unknown;
}

/**
 * Install (or confirm installed) the Stop hook, and ensure the token-count
 * data dir exists. Idempotent — safe to call on every extension activation
 * or every `token-count init` run.
 */
export function installStopHook(
  opts: InstallStopHookOptions,
): InstallStopHookResult {
  // 1. Ensure the data dir exists. tokenCountDir() respects TOKEN_COUNT_DIR
  //    so tests don't need to touch the real home.
  fs.mkdirSync(tokenCountDir(), { recursive: true });

  // 2. Resolve the Claude settings path based on scope.
  const settingsPath = resolveSettingsPath(opts);
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });

  // 3. Read current settings (if any). A missing file => empty object.
  const existing: ClaudeSettings = readJsonOrEmpty(settingsPath);

  // 4. Check whether our hook command is already registered under Stop.
  //    Idempotency: never add a duplicate entry.
  const stopHooks = existing.hooks?.Stop ?? [];
  const alreadyInstalled = stopHooks.some((matcher) =>
    matcher.hooks.some(
      (h) => h.type === "command" && h.command === opts.hookCommand,
    ),
  );
  if (alreadyInstalled) {
    return { settingsPath, wasAlreadyInstalled: true };
  }

  // 5. Merge in our new hook. We append rather than replace so we play nicely
  //    with other tools that may also register Stop hooks.
  const updated: ClaudeSettings = {
    ...existing,
    hooks: {
      ...(existing.hooks ?? {}),
      Stop: [
        ...stopHooks,
        {
          matcher: "",
          hooks: [{ type: "command", command: opts.hookCommand }],
        },
      ],
    },
  };

  // 6. Pretty-print so the file stays human-readable if users inspect it.
  fs.writeFileSync(
    settingsPath,
    JSON.stringify(updated, null, 2) + "\n",
    "utf8",
  );
  return { settingsPath, wasAlreadyInstalled: false };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function resolveSettingsPath(opts: InstallStopHookOptions): string {
  const base = opts.scope === "global" ? opts.homeDir : opts.cwd;
  return path.join(base, ".claude", "settings.json");
}

function readJsonOrEmpty(p: string): ClaudeSettings {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as ClaudeSettings;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    // If the file exists but is malformed, don't clobber it — let the user
    // see the error and fix it themselves. This is a rare case worth
    // failing loudly.
    throw err;
  }
}
