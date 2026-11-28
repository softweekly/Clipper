import type React from "react";
import { useState, useRef, useEffect } from "react";
import { Loader2, Mic, Plus, Square, Brain, Workflow } from "lucide-react";
import { api, type DirectorAgentResult, type DirectorAgentToolCall } from "../services/api";
import { directorApi } from "../services/directorApi";
import { useProjectStore, type ProjectStore } from "../store/projectStore";
import { parseDirectorResponse } from "../utils/aiDirector";
import { DirectorMemoryDialog } from "./DirectorMemoryDialog";

const SUPPORTS_FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");
import { executeTool } from "../services/toolRegistry";
import { executeBlueprint, type ProjectBlueprint } from "../utils/blueprint";
import { ChatArtifact } from "./ChatArtifact";
import { extractArtifacts } from "../lib/chatArtifacts";
import type { ChatArtifact as ChatArtifactModel } from "../types/chat";
import { importMediaPath } from "../services/mediaImport";
import type { AiSettings } from "./SettingsModal";
import type { ProjectState } from "../types/project";
import type { MemoryEntry } from "../services/api";

const selectProjectState = (store: ProjectStore): ProjectState => ({
  id: store.id,
  name: store.name,
  resolution: store.resolution,
  timeline: store.timeline,
  mediaBin: store.mediaBin,
  referenceBank: store.referenceBank,
  captions: store.captions,
  transitions: store.transitions,
  masterVolume: store.masterVolume,
});

interface AiChatProps {
  settings: AiSettings;
  selectedClipId?: string | null;
}

export const AiChat: React.FC<AiChatProps> = ({ settings, selectedClipId }) => {
  const [messages, setMessages] = useState<
    { role: "user" | "ai" | "status"; text: string; artifacts?: ChatArtifactModel[] }[]
  >([]);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  /** Tallest the prompt box grows before it starts scrolling. */
  const MAX_INPUT_HEIGHT = 140;
  const [isLoading, setIsLoading] = useState(false);
  const [mode, setMode] = useState<"chat" | "blueprint" | "workflow" | "auto">("chat");
  const [pendingBlueprint, setPendingBlueprint] = useState<ProjectBlueprint | null>(null);
  const [pendingBlueprintMode, setPendingBlueprintMode] = useState<"blueprint" | "auto">("blueprint");
  const [pendingWorkflow, setPendingWorkflow] = useState<DirectorAgentResult[] | null>(null);
  const [pendingRefinement, setPendingRefinement] = useState<{
    summary: string;
    toolCalls: { tool: string; args: Record<string, unknown>; notes?: string | null }[];
    memorySuggestions: { category: string; key: string; value: string; context?: string | null }[];
  } | null>(null);
  const [pendingFinishing, setPendingFinishing] = useState<{
    summary: string;
    actions: Array<{
      kind: string;
      assetId?: string;
      clipId?: string;
      startTime?: number;
      duration?: number;
      volume?: number;
      edge?: string;
      outputPath?: string;
    }>;
  } | null>(null);
  const [conversationContext, setConversationContext] = useState<{
    originalBrief: string;
    previousBlueprint: ProjectBlueprint | null;
    mode: "blueprint" | "auto";
  } | null>(null);
  const [memoryDialogOpen, setMemoryDialogOpen] = useState(false);
  const [useFal, setUseFal] = useState(settings.falEnabled ?? false);
  const [falStatus, setFalStatus] = useState<string | null>(null);
  const [micState, setMicState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [directorMemory, setDirectorMemory] = useState<MemoryEntry[]>([]);
  /** Vision capability per model id, so the check runs once per model. */
  const visionCacheRef = useRef(new Map<string, boolean>());
  const scrollRef = useRef<HTMLDivElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recorderStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setUseFal(settings.falEnabled ?? false);
  }, [settings.falEnabled]);

  // Editing capabilities now live in the shared tool registry, so the chat only
  // needs read access for the project context it sends to the model.
  const { mediaBin, timeline, resolution, referenceBank } = useProjectStore();
  const projectState = useProjectStore(selectProjectState);

  useEffect(() => {
    directorApi.configure(settings.headlessBackendUrl);
  }, [settings.headlessBackendUrl]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let mounted = true;

    api.onFalGenerationStatus((payload) => {
      if (!mounted) return;
      setFalStatus(payload.status);
      if (payload.phase === "done" || payload.phase === "failed") {
        setTimeout(() => setFalStatus(null), 5000);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    api.loadDirectorMemory().then((memory) => {
      if (!mounted) return;
      setDirectorMemory(memory.entries);
    }).catch((err) => {
      console.error("Failed to load Director memory:", err);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, falStatus]);

  const buildContext = () => {
    const assets = mediaBin.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      duration: a.duration,
      resolution: a.resolution,
    }));
    const clips = timeline.tracks.flatMap((t) =>
      t.clips.map((c) => ({
        id: c.id,
        track: t.id,
        assetId: c.assetId,
        startTime: c.startTime,
        duration: c.duration,
        offset: c.offset,
      })),
    );
    const references = referenceBank.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      description: r.description,
    }));
    return JSON.stringify({
      assets,
      clips,
      references,
      resolution,
      duration: timeline.duration,
      selectedClipId,
      directorMemory,
      falEnabled: useFal,
      falModel: settings.falModel,
      falImageModel: settings.falImageModel,
      falImageToVideoModel: settings.falImageToVideoModel,
    });
  };

  const runDirectorTool = async (tool: string, args: Record<string, unknown>) => {
      const enriched =
        tool === "generate_video_with_fal" || tool === "generate_image_with_fal"
          ? { add_to_timeline: true, ...args }
          : args;

      const outcome = await executeTool(tool, enriched, {
        selectedClipId,
        // Everything executed from a chat turn belongs to the Director, so an
        // undo of it can be attributed correctly.
        actor: "director",
        fal: {
          enabled: useFal,
          videoModel: settings.falModel,
          imageModel: settings.falImageModel,
          imageToVideoModel: settings.falImageToVideoModel,
          defaultDuration: settings.falDefaultDuration ?? 5,
          enhancePrompt: settings.falEnhancePrompt ?? true,
        },
        confirm: (message) => window.confirm(message),
      });

      return outcome.ok ? outcome.result : { error: outcome.error };
  };

  /** Whether the active model accepts images (cached per model id). */
  const modelSeesImages = async (model: string): Promise<boolean> => {
    const cached = visionCacheRef.current.get(model);
    if (cached !== undefined) return cached;
    try {
      const capabilities = await api.modelCapabilities(model);
      visionCacheRef.current.set(model, capabilities.vision);
      return capabilities.vision;
    } catch {
      // Older backends have no capability probe; assume text-only.
      return false;
    }
  };

  const continueWithFrames = async (
    artifacts: ChatArtifactModel[],
    results: Record<string, unknown>[],
    context: string,
  ) => {
    const imagePaths = artifacts
      .flatMap((artifact) => (artifact.kind === "image" ? [artifact.path] : []))
      .slice(0, 4);
    if (imagePaths.length === 0) return;
    if (!(await modelSeesImages(settings.model))) return;

    const summary = results
      .map((entry) => `${String(entry.tool)} → ${JSON.stringify(entry.result).slice(0, 1200)}`)
      .join("\n");
    const prompt = [
      "Tool results from your last step:",
      summary,
      "",
      `Attached: ${imagePaths.length} captured frame image(s), in the same order as the tool calls above.`,
      "Look at them and continue: state what you actually see (exposure, framing, subject, text, continuity) and take the next editing step with tool calls, or say the cut is ready. Do not capture more frames this turn.",
    ].join("\n");

    const reply = await api.chatWithAi(settings.model, prompt, context, imagePaths);
    const parsed = parseDirectorResponse(reply);
    if (!parsed.ok) return;

    const followUp = ((parsed.response.tool_calls ?? []) as DirectorAgentToolCall[])
      .filter(
        (call) =>
          call.tool !== "capture_frame" &&
          call.tool !== "contact_sheet" &&
          call.tool !== "probe_clip_frames",
      )
      .slice(0, 6);

    const followUpArtifacts: ChatArtifactModel[] = [];
    const executed: string[] = [];
    for (const call of followUp) {
      const result = await runDirectorTool(call.tool, call.args);
      followUpArtifacts.push(...extractArtifacts(result));
      executed.push(call.tool);
    }

    const text = parsed.response.response?.trim() || "Reviewed the captured frames.";
    const suffix =
      executed.length > 0
        ? `\n\nExecuted ${executed.length} follow-up tool(s): ${executed.join(", ")}.`
        : "";
    setMessages((prev) => [
      ...prev,
      {
        role: "ai" as const,
        text: `${text}${suffix}`,
        ...(followUpArtifacts.length > 0 ? { artifacts: followUpArtifacts } : {}),
      },
    ]);
  };

  /**
   * Send a prompt to the director.
   *
   * `override` lets dictation send the transcribed text without waiting for the
   * input state to settle.
   */
  useEffect(() => {
    if (SUPPORTS_FIELD_SIZING) return;
    const element = inputRef.current;
    if (!element) return;

    const resize = () => {
      element.style.height = "0px";
      const content = element.scrollHeight;
      element.style.height = `${Math.min(content, MAX_INPUT_HEIGHT)}px`;
      element.style.overflowY = content > MAX_INPUT_HEIGHT ? "auto" : "hidden";
    };

    resize();

    let lastWidth = element.clientWidth;
    const parent = element.parentElement;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      resize();
    });
    if (parent) observer.observe(parent);

    return () => observer.disconnect();
  }, [input]);

  const sendMessage = async (override?: string) => {
    const prompt = (override ?? input).trim();
    if (!prompt || isLoading) return;

    const userMsg = { role: "user" as const, text: prompt };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const context = buildContext();
      const headless = settings.headlessBackendEnabled ?? false;

      if (mode === "blueprint" || mode === "auto") {
        let blueprint: ProjectBlueprint;
        if (headless) {
          const result = (await directorApi.generateBlueprint({
            projectId: projectState.id,
            prompt,
            state: projectState,
            selectedClipId,
          })) as { ok?: boolean; blueprint?: ProjectBlueprint; error?: string };
          if (!result.ok || !result.blueprint) {
            throw new Error(result.error || "headless blueprint generation failed");
          }
          blueprint = result.blueprint;
        } else {
          blueprint = mode === "auto"
            ? ((await api.generateEditFromSource(settings.model, prompt, context)) as ProjectBlueprint)
            : ((await api.generateBlueprint(settings.model, prompt, context)) as ProjectBlueprint);
        }
        setPendingBlueprint(blueprint);
        setPendingBlueprintMode(mode === "auto" ? "auto" : "blueprint");
        setConversationContext({ originalBrief: prompt, previousBlueprint: blueprint, mode: mode === "auto" ? "auto" : "blueprint" });
        setPendingRefinement(null);
        setMessages((prev) => [
          ...prev,
          { role: "ai" as const, text: formatBlueprintSummary(blueprint, mode === "auto") },
        ]);
        return;
      }

      // Refinement feedback after a blueprint/auto-edit has been executed.
      if (conversationContext && !pendingBlueprint) {
        if (/^\s*done\s*$/i.test(prompt)) {
          setConversationContext(null);
          setMessages((prev) => [
            ...prev,
            { role: "ai" as const, text: "Got it. The edit is ready for you to review. Let me know if you want to make any other changes." },
          ]);
          return;
        }

        if (/^\s*finish\s*$/i.test(prompt)) {
          const audioLibraryPath = localStorage.getItem("clipper-audio-library-path");
          const plan = await api.suggestFinishingPass(
            settings.model,
            conversationContext.originalBrief,
            context,
            audioLibraryPath,
          );
          setPendingFinishing(plan);
          setMessages((prev) => [
            ...prev,
            {
              role: "ai" as const,
              text: `${plan.summary}\n\nProposed ${plan.actions.length} finishing action(s):\n${plan.actions
                .map((a) => `- ${a.kind}`)
                .join("\n")}`,
            },
          ]);
          return;
        }

        const plan = await api.generateRefinementPlan(
          settings.model,
          conversationContext.originalBrief,
          JSON.stringify(conversationContext.previousBlueprint),
          context,
          prompt,
        );
        setPendingRefinement(plan);

        if (plan.questions.length > 0) {
          setMessages((prev) => [
            ...prev,
            {
              role: "ai" as const,
              text: `${plan.summary}\n\n${plan.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
            },
          ]);
        } else if (plan.toolCalls.length > 0) {
          setMessages((prev) => [
            ...prev,
            {
              role: "ai" as const,
              text: `${plan.summary}\n\nProposed ${plan.toolCalls.length} edit(s):\n${plan.toolCalls
                .map((c) => `- ${c.tool}: ${JSON.stringify(c.args)}`)
                .join("\n")}`,
            },
          ]);
        } else {
          setMessages((prev) => [...prev, { role: "ai" as const, text: plan.summary }]);
        }
        return;
      }

      if (mode === "workflow") {
        const result = await api.runDirectorWorkflow(settings.model, prompt, context);
        const allCalls = result.tasks.flatMap((task) => task.tool_calls ?? []);
        setPendingWorkflow(result.tasks);
        setMessages((prev) => [
          ...prev,
          {
            role: "ai" as const,
            text: formatWorkflowSummary(result.summary, result.tasks),
          },
        ]);
        if (allCalls.length > 0) {
          setMessages((prev) => [
            ...prev,
            {
              role: "status" as const,
              text: `${allCalls.length} tool call(s) ready. Click "Run Workflow" to execute.`,
            },
          ]);
        }
        return;
      }

      let tool_calls: DirectorAgentToolCall[] = [];
      let directorResponse = "";
      if (headless) {
        const result = (await directorApi.chat({
          projectId: projectState.id,
          prompt,
          state: projectState,
          selectedClipId,
          execute: false,
        })) as {
          ok?: boolean;
          response?: string;
          tool_calls?: DirectorAgentToolCall[];
          error?: string;
        };
        if (!result.ok) {
          throw new Error(result.error || "headless chat failed");
        }
        directorResponse = result.response ?? "";
        tool_calls = result.tool_calls ?? [];
      } else {
        const reply = await api.chatWithAi(settings.model, prompt, context);
        const parsed = parseDirectorResponse(reply);
        if (!parsed.ok) {
          setMessages((prev) => [
            ...prev,
            {
              role: "ai" as const,
              text: parsed.raw || `Error parsing AI response: ${parsed.error}`,
            },
          ]);
          return;
        }
        directorResponse = parsed.response.response || "";
        tool_calls = parsed.response.tool_calls as DirectorAgentToolCall[];
      }

      const results: Record<string, unknown>[] = [];
      const artifacts: ChatArtifactModel[] = [];
      for (const call of tool_calls) {
        const result = await runDirectorTool(call.tool, call.args);
        results.push({ tool: call.tool, result });
        artifacts.push(...extractArtifacts(result));
      }

      let displayText = directorResponse || "";
      if (tool_calls.length > 0) {
        displayText += `\n\nExecuted ${tool_calls.length} tool(s): ${tool_calls
          .map((c) => c.tool)
          .join(", ")}.`;
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: displayText.trim(),
          ...(artifacts.length > 0 ? { artifacts } : {}),
        },
      ]);

      // Let the Director look at what it captured, once.
      if (!headless && tool_calls.length > 0 && artifacts.some((a) => a.kind === "image")) {
        await continueWithFrames(artifacts, results, context);
      }
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: "ai" as const, text: `Error: ${error}` },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Render a short, human-readable summary of a generated blueprint.
   */
  const formatBlueprintSummary = (blueprint: ProjectBlueprint, autoEdit = false): string => {
    const refs = blueprint.references
      .map((r) => `- ${r.id}: ${r.description}`)
      .join("\n") || "None";
    const scenes = blueprint.scenes
      .map(
        (s) =>
          `- ${s.id}: ${s.start_time}s → ${s.end_time}s | ${s.description}`,
      )
      .join("\n") || "No scenes";
    return [
      `${autoEdit ? "Auto Edit" : "Blueprint"}: ${blueprint.title}`,
      `Duration: ${blueprint.duration}s`,
      `Style: ${blueprint.global_style ?? "none"}`,
      `References:\n${refs}`,
      `Scenes:\n${scenes}`,
      `\nClick "Execute ${autoEdit ? "Auto Edit" : "Blueprint"}" to build this production.`,
    ].join("\n");
  };

  /**
   * Execute the pending blueprint step-by-step through the tool registry.
   */
  const runBlueprint = async () => {
    if (!pendingBlueprint) return;
    setIsLoading(true);
    try {
      const results = await executeBlueprint(pendingBlueprint, {
        selectedClipId,
        fal: {
          enabled: useFal,
          videoModel: settings.falModel,
          imageModel: settings.falImageModel,
          imageToVideoModel: settings.falImageToVideoModel,
          defaultDuration: settings.falDefaultDuration ?? 5,
          enhancePrompt: settings.falEnhancePrompt ?? true,
        },
        confirm: (message) => window.confirm(message),
      });

      const summary = results
        .map((r) => `${r.tool}: ${r.ok ? "✓" : `✗ ${r.error}`}`)
        .join("\n");
      const artifacts = results.flatMap((r) => extractArtifacts(r.result));

      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Executed ${results.length} blueprint step(s):\n${summary}\n\nWhat would you like to change? Describe the edits or say "done" to finish.`,
          ...(artifacts.length > 0 ? { artifacts } : {}),
        },
      ]);
      setPendingBlueprint(null);
      // Keep conversationContext alive so the next message becomes refinement feedback.
      setPendingRefinement(null);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Error executing blueprint: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Render a short, human-readable summary of a generated workflow.
   */
  const formatWorkflowSummary = (summary: string, tasks: DirectorAgentResult[]): string => {
    const lines = tasks.map((task) => {
      const calls = task.tool_calls?.length ?? 0;
      const concerns = task.concerns?.length ?? 0;
      return `- ${task.role}: ${task.summary}${calls > 0 ? ` (${calls} tool call${calls === 1 ? "" : "s"})` : ""}${concerns > 0 ? ` [${concerns} concern${concerns === 1 ? "" : "s"}]` : ""}`;
    });
    return [`Workflow: ${summary}`, "", ...lines, "", 'Click "Run Workflow" to execute the tool calls.'].join("\n");
  };

  /**
   * Execute all pending workflow tool calls sequentially.
   */
  const runWorkflow = async () => {
    if (!pendingWorkflow) return;
    const calls = pendingWorkflow.flatMap((task) => task.tool_calls ?? []);
    if (calls.length === 0) {
      setPendingWorkflow(null);
      return;
    }
    setIsLoading(true);
    try {
      const results: { tool: string; ok: boolean; error?: string }[] = [];
      const artifacts: ChatArtifactModel[] = [];
      for (const call of calls) {
        try {
          const result = await runDirectorTool(call.tool, call.args);
          artifacts.push(...extractArtifacts(result));
          results.push({ tool: call.tool, ok: true });
        } catch (error) {
          results.push({
            tool: call.tool,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      const summary = results.map((r) => `${r.tool}: ${r.ok ? "✓" : `✗ ${r.error}`}`).join("\n");
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Executed ${results.length} workflow tool call(s):\n${summary}`,
          ...(artifacts.length > 0 ? { artifacts } : {}),
        },
      ]);
      setPendingWorkflow(null);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Error executing workflow: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Apply the pending refinement plan: execute tool calls and save memory suggestions.
   */
  const applyRefinement = async () => {
    if (!pendingRefinement) return;
    setIsLoading(true);
    try {
      const results: { tool: string; ok: boolean; error?: string }[] = [];
      const artifacts: ChatArtifactModel[] = [];
      for (const call of pendingRefinement.toolCalls) {
        try {
          const result = await runDirectorTool(call.tool, call.args);
          artifacts.push(...extractArtifacts(result));
          results.push({ tool: call.tool, ok: true });
        } catch (error) {
          results.push({
            tool: call.tool,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      for (const suggestion of pendingRefinement.memorySuggestions) {
        try {
          await api.saveDirectorMemoryEntry({
            category: suggestion.category,
            key: suggestion.key,
            value: suggestion.value,
            context: suggestion.context ?? null,
            source: "refinement",
          });
        } catch (err) {
          console.error("Failed to save memory suggestion:", err);
        }
      }

      // Refresh memory in state after saving suggestions.
      try {
        const memory = await api.loadDirectorMemory();
        setDirectorMemory(memory.entries);
      } catch (err) {
        console.error("Failed to reload Director memory:", err);
      }

      const summary = results.map((r) => `${r.tool}: ${r.ok ? "✓" : `✗ ${r.error}`}`).join("\n");
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: [
            `Applied ${results.length} refinement(s):`,
            summary,
            pendingRefinement.memorySuggestions.length > 0
              ? `\nSaved ${pendingRefinement.memorySuggestions.length} preference(s) to Director memory.`
              : "",
            "\nTell me what else you'd like to change, or say 'done' to finish.",
          ]
            .filter(Boolean)
            .join("\n"),
          ...(artifacts.length > 0 ? { artifacts } : {}),
        },
      ]);
      setPendingRefinement(null);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Error applying refinement: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Apply the pending finishing pass actions to the timeline.
   */
  const applyFinishingPass = async () => {
    if (!pendingFinishing) return;
    setIsLoading(true);
    try {
      const results: { action: string; ok: boolean; error?: string }[] = [];
      for (const action of pendingFinishing.actions) {
        try {
          switch (action.kind) {
            case "add_music":
            case "add_sfx": {
              if (!action.assetId) throw new Error("missing asset path");
              const asset = await importMediaPath(action.assetId);
              useProjectStore.getState().addAsset(asset);
              let trackId = useProjectStore.getState().timeline.tracks.find((t) => t.type === "audio")?.id;
              if (!trackId) {
                useProjectStore.getState().addTrack("audio");
                trackId = useProjectStore.getState().timeline.tracks.find((t) => t.type === "audio")?.id;
              }
              if (!trackId) throw new Error("could not create audio track");
              const duration = action.duration ?? asset.duration;
              useProjectStore.getState().addClipToTrack(trackId, {
                assetId: asset.id,
                startTime: action.startTime ?? 0,
                duration,
                offset: 0,
                layer: 0,
                effects: [],
                opacity: 1,
                volume: action.volume ?? 1,
                transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 },
                keyframes: {},
                speed: 1,
              });
              break;
            }
            case "auto_color": {
              await runDirectorTool("auto_color", {
                clip_id: action.clipId,
                asset_id: action.assetId,
              });
              break;
            }
            case "generate_captions": {
              if (!action.assetId) throw new Error("missing asset id");
              await runDirectorTool("generate_captions", { asset_id: action.assetId, add_to_project: true });
              break;
            }
            case "audio_fade": {
              if (!action.clipId) throw new Error("missing clip id");
              const preset = action.edge === "in" ? "fade_in" : "fade_out";
              await runDirectorTool("apply_audio_preset", { clip_id: action.clipId, preset });
              break;
            }
            case "normalize_audio": {
              if (!action.clipId) throw new Error("missing clip id");
              await runDirectorTool("apply_audio_preset", { clip_id: action.clipId, preset: "normalize" });
              break;
            }
            case "export": {
              if (!action.outputPath) throw new Error("missing output path");
              await runDirectorTool("export_timeline", { output_path: action.outputPath });
              break;
            }
            default:
              throw new Error(`unknown finishing action: ${action.kind}`);
          }
          results.push({ action: action.kind, ok: true });
        } catch (error) {
          results.push({
            action: action.kind,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const summary = results.map((r) => `${r.action}: ${r.ok ? "✓" : `✗ ${r.error}`}`).join("\n");
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Applied ${results.length} finishing action(s):\n${summary}`,
        },
      ]);
      setPendingFinishing(null);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          role: "ai" as const,
          text: `Error applying finishing pass: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const releaseMicrophone = () => {
    recorderStreamRef.current?.getTracks().forEach((track) => track.stop());
    recorderStreamRef.current = null;
    if (recordingTimerRef.current !== null) {
      window.clearTimeout(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result ?? "");
        resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("could not read the recording"));
      reader.readAsDataURL(blob);
    });

  /**
   * Stop the recorder and transcribe the note.
   *
   * Whisper runs locally when installed; otherwise ElevenLabs Scribe is used.
   * The transcript is sent to the director immediately, because pressing the mic
   * is already the user's intent to speak a command.
   */
  const finishDictation = async () => {
    const chunks = recorderChunksRef.current;
    recorderChunksRef.current = [];
    releaseMicrophone();
    setMicState("transcribing");

    const blob = new Blob(chunks, { type: chunks[0]?.type || "audio/webm" });
    if (blob.size === 0) {
      setMicState("idle");
      return;
    }

    try {
      const base64 = await blobToBase64(blob);
      const result = await api.transcribeVoiceNote(base64, "webm");
      const transcript = result.text.trim();
      if (!transcript) {
        setMessages((prev) => [
          ...prev,
          { role: "status" as const, text: "I didn’t catch that — try recording again." },
        ]);
        setMicState("idle");
        return;
      }
      setMicState("idle");
      await sendMessage(transcript);
    } catch (error) {
      setMicState("idle");
      setMessages((prev) => [
        ...prev,
        {
          role: "status" as const,
          text: `Could not transcribe the recording: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    }
  };

  const startDictation = async () => {
    if (micState !== "idle" || isLoading) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMessages((prev) => [
        ...prev,
        { role: "status" as const, text: "Microphone capture isn’t available in this environment." },
      ]);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorderStreamRef.current = stream;
      recorderChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recorderChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        void finishDictation();
      };
      recorder.start();
      recorderRef.current = recorder;
      setMicState("recording");

      // Safety stop so a forgotten recording cannot grow without bound.
      recordingTimerRef.current = window.setTimeout(() => {
        if (recorder.state !== "inactive") recorder.stop();
      }, 120_000);
    } catch (error) {
      releaseMicrophone();
      setMicState("idle");
      setMessages((prev) => [
        ...prev,
        {
          role: "status" as const,
          text: `Microphone unavailable: ${error instanceof Error ? error.message : String(error)}`,
        },
      ]);
    }
  };

  const stopDictation = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      setMicState("transcribing");
      recorderRef.current.stop();
    }
  };

  // Release the microphone if the chat unmounts mid-recording.
  useEffect(
    () => () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      releaseMicrophone();
    },
    [],
  );

  const handleSend = () => {
    void sendMessage();
  };

  const handleNewChat = () => {
    // Stop any in-flight dictation so the new conversation starts clean.
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    releaseMicrophone();
    setMessages([]);
    setInput("");
    setFalStatus(null);
    setMicState("idle");
    setPendingBlueprint(null);
    setPendingBlueprintMode("blueprint");
    setPendingWorkflow(null);
    setPendingRefinement(null);
    setPendingFinishing(null);
    setConversationContext(null);
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] border-l border-[#222] w-full">
      <div className="p-4 border-b border-[#222] font-bold text-sm uppercase text-[#aaa] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
          AI Director
        </div>
        <div className="flex items-center gap-2">
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as "chat" | "blueprint" | "workflow" | "auto");
              setPendingBlueprint(null);
              setPendingBlueprintMode("blueprint");
              setPendingWorkflow(null);
              setPendingRefinement(null);
              setPendingFinishing(null);
              setConversationContext(null);
            }}
            title="Director mode"
            className="bg-[#1a1a1a] border border-[#333] text-[#aaa] rounded px-2 py-1 text-[10px] font-medium normal-case hover:border-[#555] focus:outline-none focus:border-purple-500 transition"
          >
            <option value="chat">Chat</option>
            <option value="blueprint">Blueprint</option>
            <option value="auto">Auto Edit</option>
            <option value="workflow">Workflow</option>
          </select>
          <button
            type="button"
            onClick={() => setMemoryDialogOpen(true)}
            title="Manage Director memory"
            className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium normal-case text-[#aaa] hover:text-white hover:bg-[#222] transition"
          >
            <Brain size={12} />
            Memory
          </button>
          <button
            type="button"
            data-testid="ai-new-chat"
            onClick={handleNewChat}
            disabled={messages.length === 0 && !isLoading}
            title="Start a new chat"
            className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium normal-case text-[#aaa] hover:text-white hover:bg-[#222] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#aaa] transition"
          >
            <Plus size={12} />
            New
          </button>
          <span className="text-[10px] text-[#666] font-mono">{settings.model}</span>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="text-center py-10 space-y-2">
            <div className="text-3xl opacity-20">🤖</div>
            <p className="text-xs text-[#666]">
              Ready to direct. Try: &quot;Import a video and place it on the
              timeline at 5s&quot; or &quot;Export the project.&quot;
              {settings.falEnabled && (
                <>
                  {" "}
                  fal.ai generation is enabled — try &quot;Generate a
                  5-second clip of a sunset over the ocean&quot; or &quot;Create
                  an image of a futuristic city skyline.&quot;
                </>
              )}
            </p>
          </div>
        )}
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] p-3 rounded-xl text-sm shadow-sm ${
                msg.role === "user"
                  ? "bg-blue-600 text-white rounded-tr-none"
                  : msg.role === "status"
                    ? "bg-[#2a1a00] text-[#ffaa33] rounded-tl-none border border-[#3a2a00]"
                    : "bg-[#1a1a1a] text-[#ccc] rounded-tl-none border border-[#2a2a2a]"
              }`}
            >
              {msg.text}
              {msg.artifacts && msg.artifacts.length > 0 && (
                <div className="mt-2 space-y-2" data-testid="chat-artifacts">
                  {msg.artifacts.map((artifact, index) => (
                    <ChatArtifact key={`${msg.role}-${index}`} artifact={artifact} />
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-[#1a1a1a] text-[#888] p-3 rounded-xl text-xs animate-pulse border border-[#2a2a2a] rounded-tl-none">
              AI Director is thinking...
            </div>
          </div>
        )}
        {falStatus && (
          <div className="flex justify-start">
            <div className="bg-[#2a1a00] text-[#ffaa33] p-3 rounded-xl text-xs border border-[#3a2a00] rounded-tl-none flex items-center gap-2">
              <span className="w-2 h-2 bg-yellow-500 rounded-full animate-pulse" />
              {falStatus}
            </div>
          </div>
        )}
      </div>

      <div className="p-3 border-t border-[#222] bg-[#121212]/80 backdrop-blur-sm">
        {settings.falEnabled && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">Use fal.ai for generation</span>
            <button
              onClick={() => setUseFal(!useFal)}
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition ${
                useFal ? "bg-purple-600" : "bg-[#333]"
              }`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition ${
                  useFal ? "translate-x-4" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
        )}
        {micState !== "idle" && (
          <p className="text-[10px] text-[#888] mb-1 px-1" data-testid="ai-mic-status">
            {micState === "recording"
              ? "Listening… click the mic again to stop and send."
              : "Transcribing your note…"}
          </p>
        )}
        {pendingBlueprint && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">
              {pendingBlueprintMode === "auto" ? "Auto edit" : "Blueprint"} ready:{" "}
              <strong className="text-white">{pendingBlueprint.title}</strong>
            </span>
            <button
              type="button"
              onClick={() => void runBlueprint()}
              disabled={isLoading}
              className="bg-purple-600 hover:bg-purple-700 text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50"
            >
              {pendingBlueprintMode === "auto" ? "Execute Auto Edit" : "Execute Blueprint"}
            </button>
          </div>
        )}
        {pendingWorkflow && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">
              Workflow ready with{" "}
              <strong className="text-white">
                {pendingWorkflow.flatMap((t) => t.tool_calls ?? []).length}
              </strong>{" "}
              tool call(s)
            </span>
            <button
              type="button"
              onClick={() => void runWorkflow()}
              disabled={isLoading}
              className="bg-blue-600 hover:bg-blue-700 text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50 flex items-center gap-1"
            >
              <Workflow size={12} />
              Run Workflow
            </button>
          </div>
        )}
        {pendingRefinement && pendingRefinement.toolCalls.length > 0 && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">
              Refinement ready with{" "}
              <strong className="text-white">{pendingRefinement.toolCalls.length}</strong> edit(s)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void applyRefinement()}
                disabled={isLoading}
                className="bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50"
              >
                Apply Edits
              </button>
              <button
                type="button"
                onClick={() => setPendingRefinement(null)}
                disabled={isLoading}
                className="bg-[#333] hover:bg-[#444] text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        {pendingFinishing && pendingFinishing.actions.length > 0 && (
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] text-[#aaa]">
              Finishing pass ready with{" "}
              <strong className="text-white">{pendingFinishing.actions.length}</strong> action(s)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void applyFinishingPass()}
                disabled={isLoading}
                className="bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50"
              >
                Apply Finishing
              </button>
              <button
                type="button"
                onClick={() => setPendingFinishing(null)}
                disabled={isLoading}
                className="bg-[#333] hover:bg-[#444] text-white px-2 py-1 rounded text-[10px] font-medium transition disabled:opacity-50"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        {conversationContext && !pendingBlueprint && !pendingRefinement && !pendingFinishing && (
          <p className="text-[10px] text-[#888] mb-1 px-1">
            Refinement mode: describe what you want changed, say &quot;finish&quot; for an automated finishing pass, or &quot;done&quot; to finish.
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            data-testid="ai-mic"
            onClick={micState === "recording" ? stopDictation : () => void startDictation()}
            disabled={micState === "transcribing" || isLoading}
            title={
              micState === "recording"
                ? "Stop and send"
                : micState === "transcribing"
                  ? "Transcribing…"
                  : "Talk to the director"
            }
            aria-label={
              micState === "recording"
                ? "Stop recording"
                : micState === "transcribing"
                  ? "Transcribing"
                  : "Talk to the director"
            }
            className={`px-2.5 py-2 rounded-lg transition disabled:opacity-50 ${
              micState === "recording"
                ? "bg-red-600 hover:bg-red-500 text-white animate-pulse"
                : "bg-[#1a1a1a] border border-[#333] text-[#bbb] hover:text-white hover:border-[#555]"
            }`}
          >
            {micState === "recording" ? (
              <Square size={14} />
            ) : micState === "transcribing" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Mic size={14} />
            )}
          </button>
          <textarea
            ref={inputRef}
            data-testid="chat-input"
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a new line, as in any chat box.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            style={
              SUPPORTS_FIELD_SIZING
                ? ({ fieldSizing: "content", maxHeight: MAX_INPUT_HEIGHT } as React.CSSProperties)
                : { maxHeight: MAX_INPUT_HEIGHT }
            }
            className="flex-1 resize-none bg-[#0a0a0a] border border-[#333] rounded-lg px-3 py-2 text-sm leading-snug focus:outline-none focus:border-blue-500"
            placeholder="Command the director..."
          />
          <button
            onClick={handleSend}
            disabled={isLoading}
            className="bg-blue-600 hover:bg-blue-700 px-3 py-2 rounded-lg transition disabled:opacity-50 font-bold"
          >
            ➔
          </button>
        </div>
      </div>
      <DirectorMemoryDialog
        isOpen={memoryDialogOpen}
        onClose={() => setMemoryDialogOpen(false)}
      />
    </div>
  );
};
