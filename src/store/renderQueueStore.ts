import { create } from "zustand";
import { api, type AudioMixClip, type RenderSegment } from "../services/api.ts";

export type RenderJobStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface RenderJob {
  id: string;
  name: string;
  outputPath: string;
  segments: RenderSegment[];
  audioClips: AudioMixClip[];
  captions: Array<{ startTime: number; endTime: number; text: string }>;
  resolution: { width: number; height: number; fps: number };
  codec?: string;
  bitrate?: string;
  /** Target integrated loudness in LUFS. */
  loudnessTarget?: number;
  status: RenderJobStatus;
  progress: { current: number; total: number } | null;
  error: string | null;
  startedAt?: number;
  completedAt?: number;
}

interface RenderQueueState {
  jobs: RenderJob[];
  addJob: (job: Omit<RenderJob, "id" | "status" | "progress" | "error">) => string;
  updateJob: (id: string, patch: Partial<RenderJob>) => void;
  cancelJob: (id: string) => void;
  removeJob: (id: string) => void;
  clearCompleted: () => void;
  processQueue: () => Promise<void>;
}

let jobCounter = 0;

export const useRenderQueueStore = create<RenderQueueState>((set, get) => ({
  jobs: [],

  addJob: (job) => {
    const id = `render-${Date.now()}-${jobCounter++}`;
    const newJob: RenderJob = {
      ...job,
      id,
      status: "pending",
      progress: null,
      error: null,
    };
    set((state) => ({ jobs: [...state.jobs, newJob] }));
    void get().processQueue();
    return id;
  },

  updateJob: (id, patch) => {
    set((state) => ({
      jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)),
    }));
  },

  cancelJob: (id) => {
    const job = get().jobs.find((j) => j.id === id);
    if (!job) return;
    if (job.status === "running") {
      void api.cancelExport();
    }
    get().updateJob(id, { status: "cancelled", error: null });
  },

  removeJob: (id) => {
    set((state) => ({
      jobs: state.jobs.filter((job) => job.id !== id),
    }));
  },

  clearCompleted: () => {
    set((state) => ({
      jobs: state.jobs.filter(
        (job) => job.status !== "completed" && job.status !== "cancelled",
      ),
    }));
  },

  processQueue: async () => {
    const { jobs, updateJob } = get();
    const running = jobs.find((j) => j.status === "running");
    if (running) return; // Only process one job at a time.

    const next = jobs.find((j) => j.status === "pending");
    if (!next) return;

    updateJob(next.id, {
      status: "running",
      progress: { current: 0, total: next.segments.length },
      startedAt: Date.now(),
    });

    const unlisten = await api.listenExportProgress((progress) => {
      updateJob(next.id, { progress });
    });

    try {
      await api.exportTimeline(next.segments, {
        outputPath: next.outputPath,
        resolution: next.resolution,
        codec: next.codec,
        bitrate: next.bitrate,
        captions: next.captions,
        audioClips: next.audioClips,
        loudnessTarget: next.loudnessTarget,
      });

      const still = get().jobs.find((j) => j.id === next.id);
      if (still?.status === "cancelled") return;
      updateJob(next.id, {
        status: "completed",
        progress: { current: next.segments.length, total: next.segments.length },
        completedAt: Date.now(),
      });
    } catch (e) {
      const still = get().jobs.find((j) => j.id === next.id);
      if (still?.status === "cancelled") return;
      updateJob(next.id, {
        status: "failed",
        error: e instanceof Error ? e.message : String(e),
      });
    } finally {
      unlisten();
      void get().processQueue();
    }
  },
}));
