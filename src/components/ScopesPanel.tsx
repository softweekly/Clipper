import React from "react";
import {
  computeScopes,
  drawHistogram,
  drawParade,
  drawVectorscope,
  drawWaveform,
  type ScopeData,
} from "../lib/scopes";

interface ScopesPanelProps {
  video: HTMLVideoElement | null;
}

const SAMPLE_WIDTH = 160;
const SAMPLE_HEIGHT = 90;
const SAMPLE_INTERVAL_MS = 200;

type ScopeKind = "waveform" | "parade" | "vectorscope" | "histogram";

const TABS: { kind: ScopeKind; label: string }[] = [
  { kind: "waveform", label: "Waveform" },
  { kind: "parade", label: "RGB Parade" },
  { kind: "vectorscope", label: "Vectorscope" },
  { kind: "histogram", label: "Histogram" },
];

function renderScope(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  kind: ScopeKind,
  scopes: ScopeData,
): void {
  switch (kind) {
    case "waveform":
      drawWaveform(ctx, width, height, scopes);
      break;
    case "parade":
      drawParade(ctx, width, height, scopes);
      break;
    case "vectorscope":
      drawVectorscope(ctx, width, height, scopes);
      break;
    case "histogram":
      drawHistogram(ctx, width, height, scopes);
      break;
  }
}

const ScopeCanvas: React.FC<{
  kind: ScopeKind;
  scopes: ScopeData;
  width: number;
  height: number;
}> = ({ kind, scopes, width, height }) => {
  const ref = React.useRef<HTMLCanvasElement>(null);

  React.useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    renderScope(ctx, canvas.width, canvas.height, kind, scopes);
  }, [kind, scopes]);

  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      className="w-full rounded bg-black"
    />
  );
};

/**
 * Live video scopes sampled from the previewed frame.
 *
 * Frames are downscaled to 160×90 and sampled ~5×/second, so the panel stays
 * cheap even while the timeline is playing.
 */
export const ScopesPanel: React.FC<ScopesPanelProps> = ({ video }) => {
  const [scopes, setScopes] = React.useState<ScopeData | null>(null);
  const [activeTab, setActiveTab] = React.useState<ScopeKind>("waveform");

  React.useEffect(() => {
    if (!video) {
      setScopes(null);
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last >= SAMPLE_INTERVAL_MS && video.readyState >= 2) {
        last = now;
        try {
          ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
          setScopes(
            computeScopes(ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)),
          );
        } catch {
          // A frame that cannot be read leaves the previous scopes on screen.
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [video]);

  return (
    <div className="absolute right-3 bottom-3 z-40 w-[300px] max-w-[85%] rounded border border-[#2a2a2a] bg-[#0b0b0b]/95 backdrop-blur p-2 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold text-[#aaa]">Scopes</span>
        <span className="text-[9px] text-[#555]">
          {video ? "live" : "no frame"}
        </span>
      </div>
      <div className="flex gap-1">
        {TABS.map((tab) => (
          <button
            key={tab.kind}
            onClick={() => setActiveTab(tab.kind)}
            className={`flex-1 text-[9px] py-0.5 rounded transition ${
              activeTab === tab.kind
                ? "bg-[#1a3a2a] text-green-400 border border-[#2a4a2a]"
                : "bg-[#161616] text-[#777] border border-[#262626] hover:text-[#aaa]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {scopes ? (
        <ScopeCanvas
          kind={activeTab}
          scopes={scopes}
          width={activeTab === "vectorscope" ? 180 : 264}
          height={activeTab === "vectorscope" ? 180 : 120}
        />
      ) : (
        <div className="text-[10px] text-[#666] py-6 text-center">
          No video frame to sample.
        </div>
      )}
    </div>
  );
};
