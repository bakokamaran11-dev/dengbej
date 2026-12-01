import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, Pause, Play, RotateCcw, Volume2, AlertCircle } from 'lucide-react';

interface AudioRecorderProps {
  onAudioReady: (audioBlob: Blob, base64: string, mimeType: string, duration: number) => void;
  isProcessing: boolean;
}

export const AudioRecorder: React.FC<AudioRecorderProps> = ({ onAudioReady, isProcessing }) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingTimeRef = useRef<number>(0);
  const animationFrameRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => {
      cleanupAudio();
    };
  }, []);

  const cleanupAudio = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
    }
  };

  const startVisualizer = (stream: MediaStream) => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioContextClass();
      audioContextRef.current = audioCtx;

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyserRef.current = analyser;

      const source = audioCtx.createMediaStreamSource(stream);
      source.connect(analyser);

      const canvas = canvasRef.current;
      if (!canvas) return;
      const canvasCtx = canvas.getContext('2d');
      if (!canvasCtx) return;

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const draw = () => {
        animationFrameRef.current = requestAnimationFrame(draw);
        analyser.getByteFrequencyData(dataArray);

        canvasCtx.clearRect(0, 0, canvas.width, canvas.height);

        const barWidth = (canvas.width / bufferLength) * 2.5;
        let barHeight;
        let x = 0;

        for (let i = 0; i < bufferLength; i++) {
          barHeight = (dataArray[i] / 255) * canvas.height * 0.9;

          // Gradient color: emerald to teal
          const gradient = canvasCtx.createLinearGradient(0, canvas.height, 0, 0);
          gradient.addColorStop(0, '#059669');
          gradient.addColorStop(0.5, '#10b981');
          gradient.addColorStop(1, '#34d399');

          canvasCtx.fillStyle = gradient;
          canvasCtx.beginPath();
          canvasCtx.roundRect(x, canvas.height - barHeight, barWidth - 1, barHeight, [2, 2, 0, 0]);
          canvasCtx.fill();

          x += barWidth + 1;
        }
      };

      draw();
    } catch {
      // Visualizer is optional if AudioContext is restricted
    }
  };

  const startRecording = async () => {
    setErrorMessage(null);
    audioChunksRef.current = [];
    setAudioUrl(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      // Determine supported mime type
      let mimeType = 'audio/webm;codecs=opus';
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        if (MediaRecorder.isTypeSupported('audio/mp4')) {
          mimeType = 'audio/mp4';
        } else if (MediaRecorder.isTypeSupported('audio/ogg')) {
          mimeType = 'audio/ogg';
        } else {
          mimeType = '';
        }
      }

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const finalBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(finalBlob);
        setAudioUrl(url);

        // Convert to base64
        const finalDuration = recordingTimeRef.current;
        const reader = new FileReader();
        reader.readAsDataURL(finalBlob);
        reader.onloadend = () => {
          const base64Audio = reader.result as string;
          onAudioReady(finalBlob, base64Audio, finalBlob.type || 'audio/webm', finalDuration);
        };

        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
        }
        if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      };

      recorder.start(250); // Collect data chunks every 250ms
      setIsRecording(true);
      setIsPaused(false);
      setRecordingTime(0);
      recordingTimeRef.current = 0;

      timerRef.current = setInterval(() => {
        recordingTimeRef.current += 1;
        setRecordingTime(recordingTimeRef.current);
      }, 1000);

      startVisualizer(stream);
    } catch {
      setErrorMessage(
        'ڕێگەپێدانی مایکرۆفۆن پێویستە بۆ تۆمارکردن. تکایە لە وێبگەڕەکەتدا ڕێگەی پێبدە.'
      );
    }
  };

  const pauseRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      if (!isPaused) {
        mediaRecorderRef.current.pause();
        setIsPaused(true);
        if (timerRef.current) clearInterval(timerRef.current);
      } else {
        mediaRecorderRef.current.resume();
        setIsPaused(false);
        timerRef.current = setInterval(() => {
          recordingTimeRef.current += 1;
          setRecordingTime(recordingTimeRef.current);
        }, 1000);
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      setIsPaused(false);
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const resetRecording = () => {
    cleanupAudio();
    setIsRecording(false);
    setIsPaused(false);
    setRecordingTime(0);
    recordingTimeRef.current = 0;
    setAudioUrl(null);
    setErrorMessage(null);
    audioChunksRef.current = [];
  };

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="flex flex-col items-center justify-center p-6 bg-slate-900/60 rounded-xl border border-slate-800/80">
      {errorMessage && (
        <div className="w-full mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Visualizer Canvas */}
      <div className="relative w-full h-24 mb-4 flex items-center justify-center bg-slate-950/80 rounded-lg border border-slate-800 overflow-hidden">
        <canvas ref={canvasRef} width={400} height={96} className="w-full h-full" />
        {!isRecording && !audioUrl && (
          <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-xs gap-2 pointer-events-none">
            <Volume2 className="w-4 h-4 text-slate-600" />
            <span>ئامادەیە بۆ تۆمارکردنی دەنگ</span>
          </div>
        )}
      </div>

      {/* Timer & Status */}
      <div className="flex items-center gap-4 mb-6">
        <div className="flex items-center gap-2 font-mono tabular-nums text-2xl font-semibold text-slate-100">
          {isRecording && (
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
          )}
          <span>{formatTime(recordingTime)}</span>
        </div>
        {isRecording && (
          <span className="text-xs text-slate-400">
            {isPaused ? 'تۆمارکردن ڕاگیراوە' : 'دەنگ تۆماردەکرێت...'}
          </span>
        )}
      </div>

      {/* Recording Control Buttons */}
      <div className="flex items-center gap-3">
        {!isRecording ? (
          <button
            onClick={startRecording}
            disabled={isProcessing}
            className="flex items-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-all shadow-lg shadow-emerald-950/50 hover:shadow-emerald-900/40 cursor-pointer"
          >
            <Mic className="w-4 h-4" />
            <span>دەستپێکردنی تۆمارکردن</span>
          </button>
        ) : (
          <>
            <button
              onClick={pauseRecording}
              className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            >
              {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{isPaused ? 'دەستپێکردنەوە' : 'ڕاگرتن'}</span>
            </button>
            <button
              onClick={stopRecording}
              className="flex items-center gap-2 px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer shadow-md shadow-rose-950"
            >
              <Square className="w-3.5 h-3.5" />
              <span>کۆتاییهێنان و ئامادەکردن</span>
            </button>
          </>
        )}

        {audioUrl && !isRecording && (
          <button
            onClick={resetRecording}
            className="flex items-center gap-1.5 px-3 py-2 text-slate-400 hover:text-slate-200 text-xs transition-colors cursor-pointer"
            title="تۆمارکردنەوە لە سەرەتاوە"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>تۆماری نوێ</span>
          </button>
        )}
      </div>

      {/* Audio Playback Preview */}
      {audioUrl && !isRecording && (
        <div className="w-full mt-4 pt-4 border-t border-slate-800/80 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>گوێگرتن لە دەنگە تۆمارکراوەکە:</span>
            <span className="font-mono tabular-nums text-emerald-400">{formatTime(recordingTime)}</span>
          </div>
          <audio src={audioUrl} controls className="w-full h-8 accent-emerald-500 rounded" />
        </div>
      )}
    </div>
  );
};
