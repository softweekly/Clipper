import type React from "react";
import { useState, useRef, useEffect } from "react";
import { Loader2, Mic, Plus, Square } from "lucide-react";
import { api } from "../services/api";
import { useProjectStore } from "../store/projectStore";
import { parseDirectorResponse } from "../utils/aiDirector";

/**
 * `field-sizing: content` lets the textarea size itself, which is immune to the
 * panel slide-in animation that made a JS measurement read the wrong width.
 * Older engines fall back to measuring in an effect.
 */
const SUPPORTS_FIELD_SIZING =
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("field-sizing", "content");
import { executeTool } from "../services/toolRegistry";

import type { AiSettings } from "./SettingsModal";

interface AiChatProps {
  settings: AiSettings;
  selectedClipId?: string | null;
}

export const AiChat: React.FC<AiChatProps> = ({ settings, selectedClipId }) => {
  const [messages, setMessages] = useState<
    { role: "user" | "ai" | "status"; text: string }[]
  >([]);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  /** Tallest the prompt box grows before it starts scrolling. */
  const MAX_INPUT_HEIGHT = 140;
  const [isLoading, setIsLoading] = useState(false);
  const [useFal, setUseFal] = useState(settings.falEnabled ?? false);
  const [falStatus, setFalStatus] = useState<string | null>(null);
  const [micState, setMicState] = useState<"idle" | "recording" | "transcribing">("idle");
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
  const { mediaBin, timeline, resolution } = useProjectStore();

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
    return JSON.stringify({
      assets,
      clips,
      resolution,
      duration: timeline.duration,
      selectedClipId,
      falEnabled: useFal,
      falModel: settings.falModel,
      falImageModel: settings.falImageModel,
      falImageToVideoModel: settings.falImageToVideoModel,
    });
  };

  /**
   * Execute one director tool call through the shared registry.
   *
   * The registry is also what the MCP bridge uses, so the in-app director and
   * external MCP clients run identical code with identical validation.
   */
  const runDirectorTool = async (tool: string, args: Record<string, unknown>) => {
      const enriched =
        tool === "generate_video_with_fal" || tool === "generate_image_with_fal"
          ? { add_to_timeline: true, ...args }
          : args;

      const outcome = await executeTool(tool, enriched, {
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

      return outcome.ok ? outcome.result : { error: outcome.error };
  };

  /**
   * Send a prompt to the director.
   *
   * `override` lets dictation send the transcribed text without waiting for the
   * input state to settle.
   */
  // Grow with the text, up to a limit, then scroll. A single-row input made
  // multi-line prompts unreadable while they were being written.
  useEffect(() => {
    // Browsers with field-sizing size the box themselves; nothing to measure.
    if (SUPPORTS_FIELD_SIZING) return;
    const element = inputRef.current;
    if (!element) return;

    const resize = () => {
      // Collapse to zero first: the box sits in a stretching flex row, so
      // `height: auto` would report the row height, not the content height.
      element.style.height = "0px";
      const content = element.scrollHeight;
      element.style.height = `${Math.min(content, MAX_INPUT_HEIGHT)}px`;
      element.style.overflowY = content > MAX_INPUT_HEIGHT ? "auto" : "hidden";
    };

    resize();

    // The panel slides in, so the first measurement can happen at a narrow width
    // where the placeholder wraps and the box looks full. Re-measure whenever the
    // container's width changes, and ignore the height changes we cause ourselves.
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
        setIsLoading(false);
        return;
      }

      const { response: directorResponse, tool_calls } = parsed.response;
      const results: Record<string, unknown>[] = [];
      for (const call of tool_calls) {
        const result = await runDirectorTool(call.tool, call.args);
        results.push({ tool: call.tool, result });
      }

      let displayText = directorResponse || "";
      if (tool_calls.length > 0) {
        displayText += `\n\nExecuted ${tool_calls.length} tool(s): ${tool_calls
          .map((c) => c.tool)
          .join(", ")}.`;
      }

      setMessages((prev) => [
        ...prev,
        { role: "ai" as const, text: displayText.trim() },
      ]);
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        { role: "ai" as const, text: `Error: ${error}` },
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
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] border-l border-[#222] w-full">
      <div className="p-4 border-b border-[#222] font-bold text-sm uppercase text-[#aaa] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
          AI Director
        </div>
        <div className="flex items-center gap-2">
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
    </div>
  );
};
