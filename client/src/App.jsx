import React, { useState, useEffect, useRef } from "react";
import io from "socket.io-client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import AudioVisualizer from "./components/AudioVisualiser";

const socket = io("http://localhost:5000");

const BATCH_TIME_MS = 4000;

export default function App() {
  const [transcript, setTranscript] = useState("");
  const [rx, setRx] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isGeneratingRx, setIsGeneratingRx] = useState(false);
  const [status, setStatus] = useState("Idle");
  const mediaRecorderRef = useRef(null);
  const [audioStream, setAudioStream] = useState(null);

  useEffect(() => {
    socket.on("transcript_stream", (data) => {
      setTranscript((prev) => prev + data.delta);
    });

    socket.on("transcript_update", (data) => {
      setTranscript(data.transcript);
    });

    socket.on("rx_stream", (data) => {
      setRx((prev) => prev + data.delta);
    });

    socket.on("rx_complete", (data) => {
      setRx(data.rx);
      setIsGeneratingRx(false);
      setStatus("RX Generated");
    });

    socket.on("recording_stopped", (data) => {
      console.log("Recording stopped");
      setStatus("Idle");
    });

    socket.on("session_cleared", () => {
      console.log("Session cleared");
      setTranscript("");
      setRx("");
      setStatus("Idle");
    });

    socket.on("error", (data) => {
      console.error("Server error:", data.message);
      setStatus("Error");
      setIsGeneratingRx(false);
    });

    return () => {
      socket.off("transcript_stream");
      socket.off("transcript_update");
      socket.off("rx_stream");
      socket.off("rx_complete");
      socket.off("recording_stopped");
      socket.off("session_cleared");
      socket.off("error");
    };
  }, []);

  const startLiveScribe = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setAudioStream(stream);

      mediaRecorderRef.current = new MediaRecorder(stream, {
        mimeType: "audio/webm;codecs=opus",
        audioBitsPerSecond: 128000,
      });

      mediaRecorderRef.current.ondataavailable = (e) => {
        if (e.data.size > 0) socket.emit("audio_chunk", e.data);
      };

      mediaRecorderRef.current.start(BATCH_TIME_MS);
      setIsRecording(true);
      setStatus("Recording");
    } catch (err) {
      console.error(err);
    }
  };

  const stopLiveScribe = () => {
    if (mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
    }

    if (audioStream) {
      audioStream.getTracks().forEach((track) => track.stop());
    }

    setIsRecording(false);
    setAudioStream(null);
    setStatus("Processing final audio...");

    socket.emit("stop_recording");
  };

  const handleGenerateRx = () => {
    if (!transcript.trim()) {
      alert("No transcript available. Please record audio first.");
      return;
    }

    setIsGeneratingRx(true);
    setStatus("Generating RX...");
    setRx(""); // Clear previous RX

    socket.emit("generate_rx", {
      transcript: transcript,
      patient_data: '{name : "", age: , gender: ""}',
    });
  };

  const handleClearSession = () => {
    socket.emit("clear_session");
  };

  const statusColor = {
    Idle: "bg-gray-600",
    Recording: "bg-red-500 animate-pulse",
    "Processing final audio...": "bg-yellow-500",
    "Generating RX...": "bg-blue-500 animate-pulse",
    "RX Generated": "bg-green-500",
    Error: "bg-red-600",
  };

  const card = "bg-white border border-slate-200 rounded-xl p-5 shadow-sm";

  return (
    <div className="min-h-screen bg-gray-50 !text-black">
      {/* HEADER */}
      <div className="bg-white border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-blue-600 rounded-lg flex items-center justify-center text-white font-bold text-xl shadow-sm">
              MS
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">
                Medical Scribe AI
              </h1>
              <p className="text-sm text-gray-600">
                Clinical documentation assistant
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-gray-100 px-4 py-2 rounded-lg">
            <div
              className={`w-2.5 h-2.5 rounded-full ${
                statusColor[status] || "bg-gray-400"
              }`}
            ></div>
            <span className="text-sm font-semibold text-gray-700">
              {status}
            </span>
          </div>
        </div>
      </div>

      {/* MAIN CONTENT */}
      <div className="py-6 px-6">
        <div className="max-w-7xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
            {/* LEFT PANEL - TRANSCRIPT */}
            <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
              <div className="bg-green-600 px-6 py-4 border-b border-green-700">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>📝</span>
                  Live Transcript
                </h2>
              </div>

              <div className="p-6">
                <div className="bg-gray-50 rounded-lg p-6 overflow-y-auto min-h-96 max-h-[600px] border border-gray-200">
                  {transcript ? (
                    <div className="whitespace-pre-wrap text-gray-800 leading-relaxed">
                      {transcript}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-center py-12">
                      <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mb-4">
                        <span className="text-4xl">🎙️</span>
                      </div>
                      <p className="text-gray-500 text-lg font-medium">
                        No transcript yet
                      </p>
                      <p className="text-gray-400 text-sm mt-2">
                        Press "Start Recording" to begin transcription
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* RIGHT PANEL - RX */}
            <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
              <div className="bg-blue-600 px-6 py-4 border-b border-blue-700 flex items-center justify-between">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>📋</span>
                  Clinical Documentation (RX)
                </h2>
                <button
                  onClick={handleGenerateRx}
                  disabled={!transcript.trim() || isGeneratingRx || isRecording}
                  className="px-4 py-2 bg-white text-blue-600 rounded-lg font-semibold text-sm hover:bg-blue-50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                >
                  {isGeneratingRx ? "Generating..." : "🔄 Generate RX"}
                </button>
              </div>

              <div className="p-6">
                <div className="prose prose-gray max-w-none bg-gray-50 rounded-lg p-6 overflow-y-auto min-h-96 max-h-[600px] border border-gray-200">
                  {rx ? (
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {rx}
                    </ReactMarkdown>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-center py-12">
                      <div className="w-20 h-20 bg-blue-100 rounded-full flex items-center justify-center mb-4">
                        <span className="text-4xl">📄</span>
                      </div>
                      <p className="text-gray-500 text-lg font-medium">
                        No RX generated yet
                      </p>
                      <p className="text-gray-400 text-sm mt-2">
                        Click "Generate RX" button after recording
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* CONTROL PANEL - BOTTOM */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 mt-5 items-stretch">
            {/* RECORDING CONTROL */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
              <div className="text-center mb-5">
                <div
                  className={`w-24 h-24 mx-auto rounded-full flex items-center justify-center mb-3 border-4 ${
                    isRecording
                      ? "bg-red-50 border-red-500 animate-pulse"
                      : "bg-blue-50 border-blue-500"
                  }`}
                >
                  <span className="text-5xl">{isRecording ? "⏹️" : "🎤"}</span>
                </div>
                <h3 className="font-bold text-gray-900 text-lg mb-1">
                  Voice Recording
                </h3>
                <p className="text-xs text-gray-500">
                  Live transcription • 4s chunks
                </p>
              </div>

              <button
                onClick={isRecording ? stopLiveScribe : startLiveScribe}
                className={`w-full py-3.5 rounded-lg font-bold transition-all shadow-sm ${
                  isRecording
                    ? "bg-red-600 hover:bg-red-700 text-white"
                    : "bg-blue-600 hover:bg-blue-700 text-white"
                }`}
              >
                {isRecording ? "⏹ Stop Recording" : "▶ Start Recording"}
              </button>
            </div>

            {/* AUDIO VISUALIZER */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
              <h3 className="text-sm font-bold mb-3 text-gray-700 flex items-center gap-2">
                <span className="w-2 h-2 bg-green-500 rounded-full animate-pulse"></span>
                Audio Input
              </h3>
              <div className="bg-gray-50 rounded-lg p-4 border border-gray-200 h-32 overflow-hidden">
                <AudioVisualizer
                  stream={audioStream}
                  isRecording={isRecording}
                />
              </div>
            </div>

            {/* SESSION CONTROL */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
              <h3 className="text-sm font-bold mb-3 text-gray-700">
                Session Management
              </h3>
              <button
                className="w-full py-3 rounded-lg font-semibold transition-all bg-gray-700 hover:bg-gray-800 text-white disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                disabled={isRecording}
                onClick={handleClearSession}
              >
                🗑️ Clear Session
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}