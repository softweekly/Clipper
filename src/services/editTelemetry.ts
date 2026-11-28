import { invoke } from "@tauri-apps/api/core";

/**
 * Append-only edit telemetry.
 *
 * Every mutating action — by the user or by the AI Director — is recorded with
 * the clips it touched, so the Director can later notice what the user keeps
 * undoing instead of guessing at their taste. The log is written by the Rust
 * side (`edit_history.rs`), which caps it per project.
 *
 * This module deliberately does not import the project store: the store imports
 * *it* (to note undo/redo), and a cycle would make both untestable.
 */

export type EditActor = "user" | "director";

/** What an undo/redo reversed. */
export interface ReversedEdit {
  eventId: string;
  tool: string;
}

export interface EditEvent {
  id: string;
  /** Milliseconds since the epoch. */
  ts: number;
  actor: EditActor;
  tool: string;
  args?: unknown;
  /** Clips created, removed, or changed by the action. */
  affectedClipIds: string[];
  /** Drag/slider gesture this event belongs to, when there was one. */
  gestureId?: string | null;
  /** Set on an undo event: which edit was rolled back. */
  reverted?: ReversedEdit | null;
}

/** How long events are batched before hitting disk. */
const FLUSH_DELAY_MS = 1500;

let activeActor: EditActor = "user";
let buffer: Array<{ projectId: string; event: EditEvent }> = [];
let lastEdit: EditEvent | null = null;
let sequence = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Run `fn` (sync) as `actor`, restoring the previous actor afterwards. */
export function runWithActor<T>(actor: EditActor, fn: () => T): T {
  const previous = activeActor;
  activeActor = actor;
  try {
    return fn();
  } finally {
    activeActor = previous;
  }
}

/** Run `fn` (async) as `actor`, restoring the previous actor afterwards. */
export async function runWithActorAsync<T>(
  actor: EditActor,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = activeActor;
  activeActor = actor;
  try {
    return await fn();
  } finally {
    activeActor = previous;
  }
}

/** Actor the current call stack belongs to. */
export function currentActor(): EditActor {
  return activeActor;
}

/** Most recent recorded event, if any. */
export function lastEditEvent(): EditEvent | null {
  return lastEdit;
}

/** Record one completed edit and schedule a flush. */
export function recordEdit(input: {
  projectId: string;
  tool: string;
  args?: unknown;
  affectedClipIds?: string[];
  gestureId?: string | null;
  actor?: EditActor;
  reverted?: ReversedEdit | null;
}): EditEvent {
  sequence += 1;
  const event: EditEvent = {
    id: `edit-${Date.now().toString(36)}-${sequence}`,
    ts: Date.now(),
    actor: input.actor ?? activeActor,
    tool: input.tool,
    affectedClipIds: (input.affectedClipIds ?? []).slice(0, 100),
    gestureId: input.gestureId ?? null,
    reverted: input.reverted ?? null,
    ...(input.args === undefined ? {} : { args: input.args }),
  };
  lastEdit = event;
  buffer.push({ projectId: input.projectId, event });
  scheduleFlush();
  return event;
}

/** Note that the most recent edit was undone. */
export function noteUndo(projectId: string): EditEvent | null {
  const reverted = lastEdit;
  return recordEdit({
    projectId,
    tool: "undo",
    affectedClipIds: reverted?.affectedClipIds ?? [],
    reverted: reverted ? { eventId: reverted.id, tool: reverted.tool } : null,
  });
}

/** Note that an undo was re-applied. */
export function noteRedo(projectId: string): EditEvent {
  return recordEdit({ projectId, tool: "redo", affectedClipIds: [] });
}

/** Events waiting to be written (tests and diagnostics). */
export function pendingEdits(): EditEvent[] {
  return buffer.map((entry) => entry.event);
}

/** Drop buffered events without writing them (project switch, tests). */
export function resetTelemetry(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  buffer = [];
  lastEdit = null;
  sequence = 0;
  activeActor = "user";
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushEditEvents();
  }, FLUSH_DELAY_MS);
}

/**
 * Write buffered events to the project's history log.
 *
 * Persistence is best-effort: the browser E2E harness and older backends have no
 * `append_edit_events` command, and losing telemetry must never break an edit.
 */
export async function flushEditEvents(): Promise<number> {
  if (buffer.length === 0) return 0;
  const pending = buffer;
  buffer = [];

  const byProject = new Map<string, EditEvent[]>();
  for (const entry of pending) {
    const list = byProject.get(entry.projectId) ?? [];
    list.push(entry.event);
    byProject.set(entry.projectId, list);
  }

  let written = 0;
  for (const [projectId, events] of byProject) {
    try {
      written += await invoke<number>("append_edit_events", { projectId, events });
    } catch {
      // No history backend (browser harness) — keep the session usable.
    }
  }
  return written;
}
