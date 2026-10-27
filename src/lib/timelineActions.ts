import { useProjectStore } from "../store/projectStore";

/**
 * Timeline commands shared by the toolbar buttons and the keyboard shortcuts, so
 * both paths do exactly the same thing.
 */

/** Split the clip under the playhead on the first unlocked track that has one. */
export function splitAtPlayhead(): { split: boolean; clipId?: string } {
  const state = useProjectStore.getState();
  const { playheadPosition, timeline } = state;

  for (const track of timeline.tracks) {
    if (track.locked) continue;
    const clip = track.clips.find(
      (candidate) =>
        playheadPosition > candidate.startTime &&
        playheadPosition < candidate.startTime + candidate.duration,
    );
    if (clip) {
      state.splitClip(clip.id, playheadPosition);
      return { split: true, clipId: clip.id };
    }
  }
  return { split: false };
}

/**
 * Delete the current selection, or the clip under the playhead when nothing is
 * selected. Returns the ids that were removed.
 */
export function deleteSelectionOrClipAtPlayhead(): string[] {
  const state = useProjectStore.getState();
  const { selectedClipIds, timeline, playheadPosition, removeClip } = state;

  if (selectedClipIds.length > 0) {
    const locked = new Set(
      timeline.tracks.filter((track) => track.locked).map((track) => track.id),
    );
    const removable = timeline.tracks
      .filter((track) => !locked.has(track.id))
      .flatMap((track) => track.clips)
      .filter((clip) => selectedClipIds.includes(clip.id))
      .map((clip) => clip.id);

    for (const id of removable) removeClip(id);
    return removable;
  }

  for (const track of timeline.tracks) {
    if (track.locked) continue;
    const clip = track.clips.find(
      (candidate) =>
        playheadPosition >= candidate.startTime &&
        playheadPosition <= candidate.startTime + candidate.duration,
    );
    if (clip) {
      removeClip(clip.id);
      return [clip.id];
    }
  }
  return [];
}

/** Move the playhead by a whole number of frames, clamped at zero. */
export function stepPlayhead(frames: number, fps: number): number {
  const state = useProjectStore.getState();
  const frameDuration = 1 / Math.max(1, fps);
  const next = Math.max(0, state.playheadPosition + frames * frameDuration);
  state.setPlayheadPosition(next);
  return next;
}
