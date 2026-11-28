import { invoke } from "@tauri-apps/api/core";
import {
  currentActor,
  flushEditEvents,
  lastEditEvent,
  noteRedo,
  noteUndo,
  pendingEdits,
  recordEdit,
  resetTelemetry,
  runWithActor,
  runWithActorAsync,
} from "../src/services/editTelemetry";

jest.mock("@tauri-apps/api/core", () => ({
  // Mirror the real command: it returns how many events were written.
  invoke: jest.fn(async (_command: string, args?: unknown) =>
    (args as { events?: unknown[] } | undefined)?.events?.length ?? 0,
  ),
}));

const invokeMock = invoke as jest.MockedFunction<typeof invoke>;

describe("edit telemetry", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetTelemetry();
    invokeMock.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("records an event with the active actor and affected clips", () => {
    const event = recordEdit({
      projectId: "p1",
      tool: "trim_clip",
      args: { clip_id: "c1", seconds: 1 },
      affectedClipIds: ["c1"],
    });

    expect(event.actor).toBe("user");
    expect(event.affectedClipIds).toEqual(["c1"]);
    expect(lastEditEvent()?.id).toBe(event.id);
    expect(pendingEdits()).toHaveLength(1);
  });

  it("uses the actor set by runWithActor and restores it after", () => {
    const inside = runWithActor("director", () => {
      const event = recordEdit({ projectId: "p1", tool: "add_clip" });
      return { actor: event.actor, current: currentActor() };
    });

    expect(inside.actor).toBe("director");
    expect(inside.current).toBe("director");
    expect(currentActor()).toBe("user");
  });

  it("keeps the actor for the whole async call, not just the sync prefix", async () => {
    const seen = await runWithActorAsync("director", async () => {
      await Promise.resolve();
      return recordEdit({ projectId: "p1", tool: "move_clip" }).actor;
    });

    expect(seen).toBe("director");
    expect(currentActor()).toBe("user");
  });

  it("points an undo at the edit it reversed", () => {
    const edit = recordEdit({
      projectId: "p1",
      tool: "set_clip_properties",
      affectedClipIds: ["c9"],
    });

    const undo = noteUndo("p1");
    expect(undo?.tool).toBe("undo");
    expect(undo?.reverted).toEqual({ eventId: edit.id, tool: "set_clip_properties" });
    expect(undo?.affectedClipIds).toEqual(["c9"]);
    // The undo itself becomes the latest event, so the next one reverses it.
    expect(lastEditEvent()?.id).toBe(undo?.id);
  });

  it("records redo without a reversal target", () => {
    recordEdit({ projectId: "p1", tool: "trim_clip" });
    const redo = noteRedo("p1");
    expect(redo.tool).toBe("redo");
    expect(redo.reverted).toBeNull();
  });

  it("flushes buffered events grouped by project", async () => {
    recordEdit({ projectId: "alpha", tool: "add_clip" });
    recordEdit({ projectId: "beta", tool: "trim_clip" });
    recordEdit({ projectId: "alpha", tool: "move_clip" });

    const written = await flushEditEvents();

    expect(written).toBe(3);
    expect(invokeMock).toHaveBeenCalledTimes(2);

    const calls = invokeMock.mock.calls.map(([command, args]) => ({
      command,
      args: args as { projectId: string; events: unknown[] },
    }));
    expect(calls.map((call) => call.command)).toEqual([
      "append_edit_events",
      "append_edit_events",
    ]);
    const alpha = calls.find((call) => call.args.projectId === "alpha");
    expect(alpha?.args.events).toHaveLength(2);
    // Flushing clears the buffer.
    expect(pendingEdits()).toHaveLength(0);
  });

  it("keeps working when the history backend is missing", async () => {
    invokeMock.mockRejectedValueOnce(new Error("no such command"));
    recordEdit({ projectId: "p1", tool: "add_clip" });
    await expect(flushEditEvents()).resolves.toBe(0);
    expect(pendingEdits()).toHaveLength(0);
  });

  it("caps affected clip ids so one bulk edit cannot bloat the log", () => {
    const ids = Array.from({ length: 150 }, (_, index) => `c${index}`);
    const event = recordEdit({ projectId: "p1", tool: "add_clip", affectedClipIds: ids });
    expect(event.affectedClipIds).toHaveLength(100);
  });

  it("resets buffers, the last event, and the actor", () => {
    runWithActor("director", () => recordEdit({ projectId: "p1", tool: "add_clip" }));
    resetTelemetry();
    expect(pendingEdits()).toHaveLength(0);
    expect(lastEditEvent()).toBeNull();
    expect(currentActor()).toBe("user");
  });
});
