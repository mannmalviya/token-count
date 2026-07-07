// Stop-hook handler — moved here from packages/cli/src/hook.ts so the VSCode
// extension can ship its own hook script without going through the CLI.
//
// Claude Code pipes a small JSON payload on stdin (session_id,
// transcript_path, cwd, hook_event_name) every time an assistant turn
// finishes. We:
//   1. Load the cursor for this session from state.json.
//   2. Parse only the new assistant turns in the transcript.
//   3. Append them to usage.jsonl.
//   4. Update the cursor to the last uuid we saw.
//
// CRITICAL: callers must wrap this in a try/catch and exit 0 unconditionally.
// This function may throw on truly unexpected I/O errors; the wrapper script
// (CLI's `hook` subcommand, or the extension's bundled hook entry) is what
// guarantees the user's session never sees a non-zero exit.
//
// All file paths it touches go through paths.ts → tokenCountDir(), which
// respects TOKEN_COUNT_DIR. Tests redirect that env var to a tmp dir.

import { appendRecords, readStateCursor, writeStateCursor } from "./storage.js";
import {
  appendPrompts,
  readAllPrompts,
} from "./storage.js";
import { parseAssistantTurns, parseUserPrompts } from "./transcript.js";

/** Shape of the JSON payload Claude Code pipes on stdin for the Stop hook. */
export interface HookPayload {
  session_id: string;
  transcript_path: string;
  // These fields are in the payload but we don't currently need them.
  cwd?: string;
  hook_event_name?: string;
}

export interface HookResult {
  /** How many new records were appended to usage.jsonl this invocation. */
  appended: number;
}

/**
 * Run the hook given an already-parsed payload. Reads/writes files under
 * TOKEN_COUNT_DIR via the core storage helpers, so tests can redirect it
 * to a tmp dir.
 */
export function runHook(payload: HookPayload): HookResult {
  // Pull the last uuid we processed for this session, if any. First run of
  // a session will have no cursor → parseAssistantTurns returns all records.
  const cursor = readStateCursor();
  const sinceUuid = cursor[payload.session_id];

  const newRecords = parseAssistantTurns(payload.transcript_path, sinceUuid);

  // Also scan for real user prompts. These aren't cursor-tracked — the
  // parser dedupes by promptId within the file, and we dedupe across files
  // against what's already in prompts.jsonl. Prompt count per transcript is
  // small, so re-scanning is cheap.
  const transcriptPrompts = parseUserPrompts(payload.transcript_path);
  const existingPromptIds = new Set(readAllPrompts().map((p) => p.prompt_id));
  const newPrompts = transcriptPrompts.filter(
    (p) => !existingPromptIds.has(p.prompt_id),
  );

  // Write both files. Order doesn't matter — each is independent and
  // append-atomic.
  if (newPrompts.length > 0) {
    appendPrompts(newPrompts);
  }

  if (newRecords.length === 0) {
    return { appended: 0 };
  }

  // Append first, then update the cursor. If a crash happens in between the
  // worst case is that next run re-parses from the old cursor and dedupes
  // via `parseAssistantTurns(…, sinceUuid)` — we'd only double-count if the
  // crash happens AFTER the append finishes, which is a tiny window. For v1
  // this is acceptable; we can add a dedupe-by-uuid scan to appendRecords
  // later if we see real duplicates in the wild.
  appendRecords(newRecords);

  const last = newRecords[newRecords.length - 1]!;
  cursor[payload.session_id] = last.turn_uuid;
  writeStateCursor(cursor);

  return { appended: newRecords.length };
}
