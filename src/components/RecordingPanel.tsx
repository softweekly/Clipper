import type React from "react";
import { useState } from "react";
import { api } from "../services/api";
import { save } from "@tauri-apps/plugin-dialog";
import { Mic, Monitor, Square, Circle } from "lucide-react";

export const RecordingPanel: React.FC = () => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordMic, setRecordMic] = useState(false);
  const [fullScreen, setFullScreen] = useState(true);
  const [outputPath, setOutputPath] = useState("recording_capture.mp4");
  const [status, setStatus] = useState("Ready");

  const pickOutput = async () => {
    const path = await save({
      filters: [{ name: "Video", extensions: ["mp4"] }],
      defaultPath: "recording_capture.mp4",
    });
    if (path) setOutputPath(path);
  };

  const handleStart = async () => {
    try {
      setStatus("Recording...");
      await api.startRecording(
        outputPath,
        fullScreen ? null : { x: 100, y: 100, width: 1280, height: 720 },
        recordMic,
      );
      setIsRecording(true);
    } catch (e) {
      setStatus("Failed to start: " + e);
      setIsRecording(false);
    }
  };

  const handleStop = async () => {
    try {
      await api.stopRecording();
      setIsRecording(false);
      setStatus(`Saved to ${outputPath}`);
    } catch (e) {
      setStatus("Failed to stop: " + e);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#121212] text-white overflow-hidden">
      <div className="p-3 border-b border-[#222]">
        <h2 className="text-sm font-bold text-[#ddd] flex items-center gap-2">
          <Monitor size={14} />
          Screen Recorder
        </h2>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        <div className="space-y-2">
          <label className="text-[11px] font-medium text-[#aaa]">Output file</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={outputPath}
              onChange={(e) => setOutputPath(e.target.value)}
              className="flex-1 bg-[#0a0a0a] border border-[#2a2a2a] rounded px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#3a7a9a]"
            />
            <button
              onClick={pickOutput}
              className="px-3 py-1.5 bg-[#1f1f1f] hover:bg-[#2a2a2a] rounded text-[11px] text-[#aaa] transition"
            >
              Browse
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <div
            className={`flex items-center justify-between p-3 rounded border cursor-pointer transition ${
              fullScreen ? "bg-[#1a3a5a]/30 border-[#3a7a9a]" : "bg-[#1a1a1a] border-[#2a2a2a]"
            }`}
            onClick={() => setFullScreen(true)}
          >
            <div className="flex items-center gap-2">
              <Monitor size={14} className="text-[#aaa]" />
              <span className="text-xs">Full Screen</span>
            </div>
            <input type="radio" checked={fullScreen} readOnly className="accent-blue-500" />
          </div>

          <div
            className={`flex items-center justify-between p-3 rounded border cursor-pointer transition ${
              !fullScreen ? "bg-[#1a3a5a]/30 border-[#3a7a9a]" : "bg-[#1a1a1a] border-[#2a2a2a]"
            }`}
            onClick={() => setFullScreen(false)}
          >
            <div className="flex items-center gap-2">
              <span className="text-xs">Custom Region (1280x720 @ 100,100)</span>
            </div>
            <input type="radio" checked={!fullScreen} readOnly className="accent-blue-500" />
          </div>
        </div>

        <div
          className="flex items-center justify-between p-3 bg-[#1a1a1a] rounded border border-[#2a2a2a] cursor-pointer"
          onClick={() => setRecordMic(!recordMic)}
        >
          <div className="flex items-center gap-2">
            <Mic size={14} className={recordMic ? "text-green-400" : "text-[#666]"} />
            <span className="text-xs">Record Microphone</span>
          </div>
          <input
            type="checkbox"
            checked={recordMic}
            onChange={() => {}}
            className="w-4 h-4 accent-blue-600"
          />
        </div>

        <button
          onClick={isRecording ? handleStop : handleStart}
          className={`w-full py-3 rounded-lg font-bold transition shadow-lg flex items-center justify-center gap-2 ${
            isRecording
              ? "bg-[#333] hover:bg-[#444] text-white"
              : "bg-[#cc3333] hover:bg-[#dd4444] text-white shadow-red-900/20"
          }`}
        >
          {isRecording ? (
            <>
              <Square size={14} />
              STOP RECORDING
            </>
          ) : (
            <>
              <Circle size={14} className="fill-white" />
              START RECORDING
            </>
          )}
        </button>

        <div className="text-[10px] text-[#666] text-center">{status}</div>
      </div>
    </div>
  );
};
