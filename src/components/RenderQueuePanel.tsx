import React from "react";
import { useRenderQueueStore, type RenderJobStatus } from "../store/renderQueueStore.ts";
import { X, Trash2, CheckCircle, AlertCircle, Loader2, Film } from "lucide-react";

interface RenderQueuePanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export const RenderQueuePanel: React.FC<RenderQueuePanelProps> = ({
  isOpen,
  onClose,
}) => {
  const { jobs, cancelJob, removeJob, clearCompleted } = useRenderQueueStore();

  if (!isOpen) return null;

  const running = jobs.find((j) => j.status === "running");
  const pending = jobs.filter((j) => j.status === "pending").length;
  const completed = jobs.filter((j) => j.status === "completed").length;
  const failed = jobs.filter((j) => j.status === "failed").length;

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-80 bg-[#121212] border-l border-[#222] shadow-2xl flex flex-col">
      <Header onClose={onClose} />
      <StatusBar
        running={!!running}
        pending={pending}
        completed={completed}
        failed={failed}
      />
      <JobList jobs={jobs} onCancel={cancelJob} onRemove={removeJob} />
      <Footer jobs={jobs} onClear={clearCompleted} />
    </div>
  );
};

const Header: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <div className="p-3 border-b border-[#222] flex items-center justify-between">
    <div className="flex items-center gap-2 text-sm font-semibold text-[#ddd]">
      <Film size={14} className="text-[#1a7a4a]" />
      Render Queue
    </div>
    <button onClick={onClose} className="text-[#888] hover:text-white transition">
      <X size={16} />
    </button>
  </div>
);

interface StatusBarProps {
  running: boolean;
  pending: number;
  completed: number;
  failed: number;
}

const StatusBar: React.FC<StatusBarProps> = ({ running, pending, completed, failed }) => (
  <div className="px-3 py-2 border-b border-[#222] flex gap-3 text-[10px] text-[#aaa]">
    <span className={running ? "text-yellow-400" : ""}>{running ? "Rendering" : "Idle"}</span>
    {pending > 0 && <span>{pending} pending</span>}
    {completed > 0 && <span className="text-green-400">{completed} done</span>}
    {failed > 0 && <span className="text-red-400">{failed} failed</span>}
  </div>
);

interface JobListProps {
  jobs: ReturnType<typeof useRenderQueueStore.getState>["jobs"];
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}

const JobList: React.FC<JobListProps> = ({ jobs, onCancel, onRemove }) => {
  if (jobs.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto p-3">
        <div className="text-center py-10 text-[#555] text-xs">
          <Film size={24} className="mx-auto mb-2 opacity-30" />
          No render jobs yet.
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-2">
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} onCancel={onCancel} onRemove={onRemove} />
      ))}
    </div>
  );
};

interface JobCardProps {
  job: JobListProps["jobs"][number];
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}

const JobCard: React.FC<JobCardProps> = ({ job, onCancel, onRemove }) => {
  const isTerminal =
    job.status === "completed" || job.status === "failed" || job.status === "cancelled";

  return (
    <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded p-2.5 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#ccc] truncate">{job.name}</p>
          <p className="text-[9px] text-[#666]">
            {job.resolution.width}×{job.resolution.height} @ {job.resolution.fps}fps
            {job.codec && ` · ${job.codec}`}
          </p>
        </div>
        <StatusIcon status={job.status} />
      </div>

      {job.progress && job.status === "running" && (
        <ProgressBar current={job.progress.current} total={job.progress.total} />
      )}

      {job.error && <div className="text-[9px] text-red-400 line-clamp-2">{job.error}</div>}

      <div className="flex gap-2">
        {job.status === "running" && (
          <button
            onClick={() => onCancel(job.id)}
            className="flex-1 bg-[#2a2a2a] hover:bg-[#3a2a2a] text-[#e68a8a] text-[10px] font-medium py-1 rounded transition"
          >
            Cancel
          </button>
        )}
        {isTerminal && (
          <button
            onClick={() => onRemove(job.id)}
            className="flex-1 bg-[#2a2a2a] hover:bg-[#333] text-[#888] text-[10px] font-medium py-1 rounded transition flex items-center justify-center gap-1"
          >
            <Trash2 size={10} />
            Remove
          </button>
        )}
      </div>
    </div>
  );
};

const ProgressBar: React.FC<{ current: number; total: number }> = ({ current, total }) => {
  const pct = Math.round((current / Math.max(1, total)) * 100);
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[9px] text-[#aaa]">
        <span>
          Segment {current} of {total}
        </span>
        <span>{pct}%</span>
      </div>
      <div className="h-1 bg-[#2a2a2a] rounded overflow-hidden">
        <div
          className="h-full bg-[#1a7a4a] transition-all duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
};

const StatusIcon: React.FC<{ status: RenderJobStatus }> = ({ status }) => {
  switch (status) {
    case "running":
      return <Loader2 size={14} className="text-yellow-400 animate-spin" />;
    case "completed":
      return <CheckCircle size={14} className="text-green-400" />;
    case "failed":
      return <AlertCircle size={14} className="text-red-400" />;
    case "cancelled":
      return <X size={14} className="text-[#666]" />;
    default:
      return <div className="w-2 h-2 rounded-full bg-[#555]" />;
  }
};

const Footer: React.FC<{
  jobs: JobListProps["jobs"];
  onClear: () => void;
}> = ({ jobs, onClear }) => {
  const hasTerminal = jobs.some(
    (j) => j.status === "completed" || j.status === "cancelled",
  );
  if (!hasTerminal) return null;

  return (
    <div className="p-3 border-t border-[#222]">
      <button
        onClick={onClear}
        className="w-full bg-[#2a2a2a] hover:bg-[#333] text-[#aaa] text-xs py-1.5 rounded transition"
      >
        Clear completed
      </button>
    </div>
  );
};
