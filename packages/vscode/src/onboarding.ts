// First-run setup for the extension.
//
// Goal: make the marketplace-installed extension start recording out of
// the box. The setup CTA lives inside the extension's sidebar webview
// (see sidebar-view.ts → renderSetupHtml) — clicking it routes through
// the `tokenCount.setUpHook` command, which calls `runSetupCommand`
// from this file.
//
// Onboarding does three things, all from inside VSCode:
//   1. Copy our bundled dist/hook.cjs out to ~/.token-count/bin/hook.js
//      (so it survives extension uninstall — it's a real file on disk
//      that Claude Code's hook system invokes via plain `node`).
//   2. Register a Stop hook in ~/.claude/settings.json running
//      `node ~/.token-count/bin/hook.js`. Idempotent — if our entry is
//      already there, this is a no-op.
//   3. Backfill from existing transcripts under ~/.claude/projects so
//      the dashboard isn't empty until the next Claude Code session.
//
// On every activation we silently re-copy hook.cjs to the on-disk
// location so an extension update keeps the script in sync with the
// bundled core code.

import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  installStopHook,
  backfillFromClaudeProjects,
} from "@token-count/core";

const execFileAsync = promisify(execFile);

/** Where the Stop-hook script ends up after onboarding. */
function hookScriptPath(home: string): string {
  return path.join(home, ".token-count", "bin", "hook.js");
}

/** Shell command we register in Claude Code's settings.json. */
function hookShellCommand(home: string): string {
  return `node ${hookScriptPath(home)}`;
}

/** Where the bundled-by-esbuild hook script lives inside the .vsix. */
function bundledHookCjsPath(extensionPath: string): string {
  return path.join(extensionPath, "dist", "hook.cjs");
}

/**
 * True if either (a) we've already installed our own hook script, or
 * (b) some token-count-shaped Stop hook is already registered (e.g. the
 * user installed the CLI separately and ran `token-count init`). In
 * either case the user is "set up" — the extension's file watcher will
 * pick up the records the existing hook is producing.
 */
export function isAlreadyOnboarded(home: string): boolean {
  // Our marker — present iff we've onboarded this user before.
  if (fs.existsSync(hookScriptPath(home))) return true;

  // Walk Claude Code's Stop hooks looking for anything token-count-shaped.
  const settingsPath = path.join(home, ".claude", "settings.json");
  if (!fs.existsSync(settingsPath)) return false;
  try {
    const cfg = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    const stopHooks = cfg?.hooks?.Stop;
    if (!Array.isArray(stopHooks)) return false;
    for (const matcher of stopHooks) {
      for (const h of matcher?.hooks ?? []) {
        if (
          typeof h?.command === "string" &&
          (h.command.includes("token-count") ||
            h.command.includes(".token-count/"))
        ) {
          return true;
        }
      }
    }
  } catch {
    // Malformed settings.json — treat as not-onboarded so the user can
    // repair things by running the setup again.
  }
  return false;
}

/**
 * Keep the on-disk hook script in sync with whatever extension version
 * is currently installed. Called on every activation. No-op if the user
 * isn't onboarded yet.
 */
export function syncHookScriptIfOnboarded(
  context: vscode.ExtensionContext,
): void {
  const home = os.homedir();
  if (!isAlreadyOnboarded(home)) return;

  // Cheap unconditional copy (~130KB). Ensures an extension update
  // refreshes the hook script even if nothing else changed.
  try {
    const dst = hookScriptPath(home);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(bundledHookCjsPath(context.extensionPath), dst);
  } catch (err) {
    // Permissions / FS errors aren't worth surfacing to the user on
    // every activation. Log so we'd see it in the extension host output.
    console.error("[token-count] hook sync failed:", err);
  }
}

/**
 * The `tokenCount.setUpHook` command — invoked by the sidebar's
 * "Set Up" button OR directly from the command palette. Returns
 * `true` on success so callers (extension.ts) can refresh the
 * sidebar to switch from the setup view back to the stat-card view.
 */
export async function runSetupCommand(
  context: vscode.ExtensionContext,
): Promise<boolean> {
  return runOnboarding(context);
}

// ---------------------------------------------------------------------------
// internals
// ---------------------------------------------------------------------------

/**
 * The actual setup. Returns true on success so callers can dispose any
 * UI they were showing as part of the prompt.
 */
async function runOnboarding(
  context: vscode.ExtensionContext,
): Promise<boolean> {
  const home = os.homedir();

  // Without `node` on PATH the hook would silently produce no data. Catch
  // it up front so the user gets a clear error instead of a confusing
  // "extension shows zeros" experience later.
  try {
    await execFileAsync("node", ["--version"]);
  } catch {
    vscode.window.showErrorMessage(
      "Token Count: `node` was not found on your PATH. Install Node.js 18+ and re-run `Token Count: Set Up Hook` from the command palette.",
    );
    return false;
  }

  return await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Token Count: setting up",
      cancellable: false,
    },
    async (progress) => {
      progress.report({ message: "Copying hook script" });
      try {
        const dst = hookScriptPath(home);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(bundledHookCjsPath(context.extensionPath), dst);
      } catch (err) {
        vscode.window.showErrorMessage(
          `Token Count: could not write hook script. ${(err as Error).message}`,
        );
        return false;
      }

      progress.report({ message: "Registering Stop hook with Claude Code" });
      try {
        installStopHook({
          scope: "global",
          homeDir: home,
          cwd: process.cwd(),
          hookCommand: hookShellCommand(home),
        });
      } catch (err) {
        vscode.window.showErrorMessage(
          `Token Count: could not edit ~/.claude/settings.json. ${(err as Error).message}`,
        );
        return false;
      }

      progress.report({ message: "Importing existing transcripts" });
      let imported = 0;
      const projectsDir = path.join(home, ".claude", "projects");
      if (fs.existsSync(projectsDir)) {
        try {
          const r = backfillFromClaudeProjects({ projectsDir });
          imported = r.appended;
        } catch (err) {
          // Backfill failure isn't fatal — going-forward recording still
          // works. Log so it appears in the extension host output.
          console.error("[token-count] backfill failed:", err);
        }
      }

      vscode.window.showInformationMessage(
        imported > 0
          ? `Token Count is recording. Imported ${imported} turns from your Claude Code history.`
          : "Token Count is recording. New Claude Code turns will appear in the dashboard.",
      );
      return true;
    },
  );
}
