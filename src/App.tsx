import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Mic,
  Upload,
  Sparkles,
  HelpCircle,
  Play,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Layers,
  ChevronDown,
  Trash2,
  ListMusic,
  Clock,
  Video,
} from 'lucide-react';
import { AudioRecorder } from './components/AudioRecorder';
import { FileUploader, type UploadedAudioPayload } from './components/FileUploader';
import { TranscriptEditor } from './components/TranscriptEditor';
import { AiToolsBar } from './components/AiToolsBar';
import {
  ModelGuideModal,
  TRANSCRIPTION_LEVELS,
  type TranscriptionThinkingLevel,
} from './components/ModelGuideModal';
import { HistoryDrawer } from './components/HistoryDrawer';
import { TranscriptionRecord, AudioQueueItem } from './types';
import { createSyntheticSampleAudio } from './utils/sampleAudio';
import { processAndChunkAudio, offsetTranscriptTimestamps } from './utils/audioProcessor';
import { postJsonWithRetry } from './utils/apiClient';

const transcriptionModel = 'gemini-3.8-flash';

export default function App() {
  // Input mode
  const [activeTab, setActiveTab] = useState<'mic' | 'file' | 'video'>('file');

  // Multi-Audio Queue State (each audio item has its own isolated transcript & status)
  const [audioQueue, setAudioQueue] = useState<AudioQueueItem[]>([]);
  const audioQueueRef = useRef<AudioQueueItem[]>([]);
  audioQueueRef.current = audioQueue;
  const [activeAudioId, setActiveAudioId] = useState<string | null>(null);
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);

  // Model & Options State
  const [thinkingLevel, setThinkingLevel] = useState<TranscriptionThinkingLevel>('MEDIUM');
  const [includeTimestamps, setIncludeTimestamps] = useState<boolean>(true);
  const [enableDiarization, setEnableDiarization] = useState<boolean>(false);
  const [enhanceAudio, setEnhanceAudio] = useState<boolean>(false);
  const [enableChunking, setEnableChunking] = useState<boolean>(true);
  const [customGlossary, setCustomGlossary] = useState<string>('');
  const [apiConfigured, setApiConfigured] = useState<boolean | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeyError, setApiKeyError] = useState('');
  const [rememberKey, setRememberKey] = useState(true);

  const forgetApiKey = async () => {
    await fetch('/api/config', { method: 'DELETE' }).catch(() => {});
    setApiConfigured(false);
  };

  useEffect(() => {
    fetch('/api/config')
      .then((response) => response.json())
      .then((data) => setApiConfigured(Boolean(data.configured)))
      .catch(() => setApiConfigured(false));
  }, []);

  const configureApiKey = async (event: React.FormEvent) => {
    event.preventDefault();
    setApiKeyError('');
    try {
      const response = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKeyInput, remember: rememberKey }),
      });
      const data = await response.json();
      if (!response.ok) {
        setApiKeyError(data.error || 'کلیلی API قبووڵ نەکرا.');
        return;
      }
      setApiKeyInput('');
      setApiConfigured(true);
    } catch {
      setApiKeyError('پەیوەندی لەگەڵ بەرنامەکە سەرکەوتوو نەبوو.');
    }
  };

  // History State
  const [history, setHistory] = useState<TranscriptionRecord[]>(() => {
    try {
      const saved = localStorage.getItem('kurdish_stt_history');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Modals & Drawers
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Sync history to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('kurdish_stt_history', JSON.stringify(history));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }, [history]);

  // Currently selected audio item
  const activeItem = useMemo(
    () => audioQueue.find((item) => item.id === activeAudioId) || audioQueue[0] || null,
    [audioQueue, activeAudioId]
  );

  const isAnyTranscribing = useMemo(
    () => isBatchRunning || audioQueue.some((item) => item.status === 'transcribing'),
    [isBatchRunning, audioQueue]
  );

  // Add microphone recording as a new isolated item in the queue
  const handleAudioFromMic = (_blob: Blob, base64: string, mime: string, duration: number) => {
    const newId = `mic_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setAudioQueue((prev) => {
      const nextIndex = prev.length + 1;
      const newItem: AudioQueueItem = {
        id: newId,
        indexNumber: nextIndex,
        title: `تۆماری مایکرۆفۆن #${nextIndex} (${duration} چرکە)`,
        base64,
        mimeType: mime,
        duration,
        status: 'idle',
        transcript: '',
        error: null,
        modelUsed: transcriptionModel,
      };
      return [...prev, newItem];
    });
    setActiveAudioId(newId);
  };

  // Add multiple uploaded files as separate isolated items in the queue
  const handleFilesFromUploader = (items: UploadedAudioPayload[]) => {
    if (items.length === 0) return;
    const baseTime = Date.now();
    let firstNewId: string | null = null;

    setAudioQueue((prev) => {
      const startIndex = prev.length;
      const newQueueItems: AudioQueueItem[] = items.map((payload, idx) => {
        const id = `file_${baseTime}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        if (idx === 0) firstNewId = id;
        return {
          id,
          indexNumber: startIndex + idx + 1,
          title: payload.file.name,
          base64: payload.base64,
          mimeType: payload.mimeType,
          duration: payload.duration,
          fileSize: payload.file.size,
          serverFileId: payload.serverFileId,
          status: 'idle',
          transcript: '',
          error: null,
          modelUsed: transcriptionModel,
        };
      });
      return [...prev, ...newQueueItems];
    });

    if (firstNewId && !activeAudioId) {
      setActiveAudioId(firstNewId);
    } else if (firstNewId) {
      setActiveAudioId(firstNewId);
    }
  };

  // Quick Sample Audio Loader (adds a sample item to the queue)
  const handleLoadSample = () => {
    const { base64 } = createSyntheticSampleAudio();
    const newId = `sample_${Date.now()}`;
    setAudioQueue((prev) => {
      const nextIndex = prev.length + 1;
      const sampleItem: AudioQueueItem = {
        id: newId,
        indexNumber: nextIndex,
        title: `نموونەی دەنگی تاقیکردنەوە #${nextIndex} (WAV)`,
        base64,
        mimeType: 'audio/wav',
        duration: 3,
        status: 'idle',
        transcript: '',
        error: null,
        modelUsed: transcriptionModel,
      };
      return [...prev, sampleItem];
    });
    setActiveAudioId(newId);
  };

  // Transcribe a single specific audio item by ID (keeps its transcript 100% isolated)
  const transcribeSingleItemById = async (targetId: string) => {
    const targetItem = audioQueueRef.current.find((item) => item.id === targetId);
    if (!targetItem) return;

    setActiveAudioId(targetId);
    const startedAt = performance.now();

    // Mark item as transcribing and clear its previous error
    setAudioQueue((prev) =>
      prev.map((item) =>
        item.id === targetId
          ? {
              ...item,
              status: 'transcribing',
              error: null,
              chunkProgress: null,
              elapsedMs: null,
            }
          : item
      )
    );

    try {
      // Large uploaded files: the local server extracts mono audio with FFmpeg and cuts it
      // into ~5 minute pieces at natural pauses. Mic/sample items keep the in-browser path.
      type PlannedChunk = { startOffsetSec: number; payload: Record<string, unknown> };
      let chunks: PlannedChunk[] = [];
      if (targetItem.serverFileId) {
        setAudioQueue((prev) =>
          prev.map((item) =>
            item.id === targetId ? { ...item, chunkProgress: { current: 0, total: 0, phase: 'prepare' } } : item
          )
        );
        const prep = await postJsonWithRetry<{ duration?: number; chunks?: { index: number; start: number; end: number }[]; error?: string }>(
          '/api/prepare',
          { fileId: targetItem.serverFileId, chunkSec: enableChunking ? 300 : 600, enhanceAudio },
          0
        );
        if (!prep.ok || !prep.data?.chunks?.length) {
          throw new Error(prep.data?.error || `ئامادەکردنی دەنگ سەرکەوتوو نەبوو (HTTP ${prep.status})`);
        }
        if (prep.data.duration && !targetItem.duration) {
          const d = Math.round(prep.data.duration);
          setAudioQueue((prev) => prev.map((item) => (item.id === targetId ? { ...item, duration: d } : item)));
        }
        setAudioQueue((prev) =>
          prev.map((item) =>
            item.id === targetId ? { ...item, chunkProgress: { current: 1, total: prep.data!.chunks!.length, phase: 'transcribe' } } : item
          )
        );
        chunks = prep.data.chunks.map((c) => ({
          startOffsetSec: Math.round(c.start),
          payload: { fileId: targetItem.serverFileId, chunkIndex: c.index },
        }));
      } else {
        const local = await processAndChunkAudio(targetItem.base64, targetItem.mimeType, {
          enhanceAudio,
          enableChunking,
          chunkDurationSec: 90,
        });
        chunks = local.map((c) => ({
          startOffsetSec: c.startOffsetSec,
          payload: { audioData: c.base64, mimeType: c.mimeType },
        }));
      }

      let accumulatedText = '';
      let finalModel = transcriptionModel;

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunks.length > 1) {
          setAudioQueue((prev) =>
            prev.map((item) =>
              item.id === targetId
                ? { ...item, chunkProgress: { current: i + 1, total: chunks.length, phase: 'transcribe' } }
                : item
            )
          );
        }

        const { ok, status, data } = await postJsonWithRetry<{
          success?: boolean;
          text?: string;
          model?: string;
          error?: string;
        }>('/api/transcribe', {
          ...chunk.payload,
          model: transcriptionModel,
          thinkingLevel,
          dialect: 'sorani',
          includeTimestamps,
          enableDiarization,
          customGlossary,
        }, 0); // no client retries: the server already retries and falls back to backup models

        if (!ok || !data || typeof data.text !== 'string') {
          if (chunks.length > 1 && accumulatedText) {
            // keep what was already transcribed
            setAudioQueue((prev) =>
              prev.map((item) => (item.id === targetId ? { ...item, transcript: accumulatedText } : item))
            );
          }
          throw new Error(
            (chunks.length > 1 ? `بەشی ${i + 1} لە ${chunks.length}: ` : '') +
              (typeof data?.error === 'string'
                ? data.error
                : `هەڵەیەک لە وەڵامی سێرڤەردا ڕوویدا (HTTP ${status})`)
          );
        }

        const chunkText = offsetTranscriptTimestamps(data.text.trim(), chunk.startOffsetSec);
        accumulatedText = accumulatedText ? `${accumulatedText}\n${chunkText}` : chunkText;
        finalModel = data.model || transcriptionModel;

        // Progressive update strictly inside this item's isolated transcript slot
        setAudioQueue((prev) =>
          prev.map((item) =>
            item.id === targetId
              ? {
                  ...item,
                  transcript: accumulatedText,
                  modelUsed: finalModel,
                }
              : item
          )
        );
      }

      const elapsedMs = performance.now() - startedAt;

      setAudioQueue((prev) =>
        prev.map((item) =>
          item.id === targetId
            ? {
                ...item,
                status: 'completed',
                transcript: accumulatedText,
                modelUsed: finalModel,
                thinkingLevel,
                elapsedMs,
                chunkProgress: null,
              }
            : item
        )
      );

      // Save to history
      if (accumulatedText) {
        const wordCount = accumulatedText.trim().split(/\s+/).length;
        const newRecord: TranscriptionRecord = {
          id: `${Date.now()}_${targetId}`,
          createdAt: new Date().toISOString(),
          title: targetItem.title,
          duration: targetItem.duration,
          text: accumulatedText,
          model: finalModel,
          dialect: 'سۆرانی',
          wordCount,
          charCount: accumulatedText.length,
        };
        setHistory((prev) => [newRecord, ...prev.slice(0, 29)]);
      }
    } catch (err: any) {
      setAudioQueue((prev) =>
        prev.map((item) =>
          item.id === targetId
            ? {
                ...item,
                status: 'error',
                error: err?.message || 'پەیوەندی لەگەڵ سێرڤەر سەرکەوتوو نەبوو',
                chunkProgress: null,
              }
            : item
        )
      );
    }
  };

  // Transcribe all pending items in the queue one-by-one sequentially
  const handleTranscribeAllSequentially = async () => {
    const currentList = audioQueueRef.current;
    if (currentList.length === 0 || isAnyTranscribing) return;
    setIsBatchRunning(true);

    try {
      const targets = currentList.filter((item) => item.status !== 'completed' || !item.transcript);
      const listToRun = targets.length > 0 ? targets : currentList;

      for (const item of listToRun) {
        await transcribeSingleItemById(item.id);
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  // Update transcript of a specific item
  const handleUpdateItemTranscript = (id: string, newText: string) => {
    setAudioQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, transcript: newText } : item))
    );
  };

  // Remove a single item from the queue and re-number remaining items
  const handleRemoveQueueItem = (id: string) => {
    const removed = audioQueueRef.current.find((item) => item.id === id);
    if (removed?.serverFileId) {
      fetch(`/api/media/${removed.serverFileId}`, { method: 'DELETE' }).catch(() => {});
    }
    setAudioQueue((prev) => {
      const filtered = prev.filter((item) => item.id !== id);
      return filtered.map((item, idx) => ({
        ...item,
        indexNumber: idx + 1,
      }));
    });
    if (activeAudioId === id) {
      const remaining = audioQueue.filter((item) => item.id !== id);
      setActiveAudioId(remaining[0]?.id || null);
    }
  };

  const handleSelectFromHistory = (record: TranscriptionRecord) => {
    const newId = `hist_${record.id}`;
    setAudioQueue((prev) => {
      const existing = prev.find((i) => i.id === newId);
      if (existing) return prev;
      const nextIndex = prev.length + 1;
      return [
        ...prev,
        {
          id: newId,
          indexNumber: nextIndex,
          title: record.title,
          base64: '',
          mimeType: 'audio/mp3',
          duration: record.duration,
          status: 'completed',
          transcript: record.text,
          error: null,
          modelUsed: record.model,
        },
      ];
    });
    setActiveAudioId(newId);
  };

  const handleDeleteHistoryItem = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearHistory = () => {
    setHistory([]);
  };

  const handleResetWorkspace = () => {
    setAudioQueue([]);
    setActiveAudioId(null);
    setIsBatchRunning(false);
  };

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const completedCount = audioQueue.filter((i) => i.status === 'completed').length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-kurdish selection:bg-emerald-500/30 selection:text-emerald-200">
      {apiConfigured === false && (
        <div className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={configureApiKey} className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl text-right">
            <h2 className="text-lg font-bold text-white">پەیوەستکردن بە Gemini 3.8 Flash</h2>
            <p className="mt-2 text-sm leading-7 text-slate-300">
              کلیلی Google AI Studio لێرە دابنێ. ئەگەر «لەم کۆمپیوتەرە بیپارێزە» هەڵبژێردرابێت، کلیلەکە بە شێوەی شفرەکراو (Windows DPAPI) تەنها لەم کۆمپیوتەرە خەزن دەکرێت و جارێکی تر داوات لێناکرێتەوە.
            </p>
            <label className="block mt-5 text-xs font-medium text-slate-300" htmlFor="gemini-api-key">
              Gemini API key
            </label>
            <input
              id="gemini-api-key"
              type="password"
              autoComplete="off"
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-left font-mono text-sm outline-none focus:border-emerald-500"
              dir="ltr"
              required
            />
            <label className="mt-3 flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" checked={rememberKey} onChange={(e) => setRememberKey(e.target.checked)} />
              <span>لەم کۆمپیوتەرە بیپارێزە</span>
            </label>
            {apiKeyError && <p className="mt-2 text-xs text-red-400">{apiKeyError}</p>}
            <button
              type="submit"
              className="mt-5 w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              پەیوەستکردن و دەستپێکردن
            </button>
            <p className="mt-3 text-[11px] leading-5 text-slate-500">
              بەرنامەکە هیچ کڕینێک ناکات. کاتێک سنووری Free tier پڕ بوو، پێویستە چاوەڕوانی نوێبوونەوەی quota بکەیت.
            </p>
          </form>
        </div>
      )}
      {/* Top Bar Contract: Zone 1 (Wordmark) - Zone 2 (Nav links) - Zone 3 (Action) */}
      <header className="sticky top-0 z-40 bg-slate-950/90 backdrop-blur-md border-b border-slate-800/80 px-6 py-3.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-lg font-bold tracking-tight text-white whitespace-nowrap">
              Dengbêj · دەنگبێژ
            </span>
          </div>

          {/* Zone 2: 4 single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-400">
            <a href="#studio" className="hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0">
              ستۆدیۆی شیکاری
            </a>
            <a
              href="#guide"
              onClick={(e) => {
                e.preventDefault();
                setIsGuideOpen(true);
              }}
              className="hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              بەراوردی ڕێکخستنەکان
            </a>
            <a
              href="#history"
              onClick={(e) => {
                e.preventDefault();
                setIsHistoryOpen(true);
              }}
              className="hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <span>مێژووی شیکراوەکان</span>
              {history.length > 0 && (
                <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.2 bg-slate-800 text-slate-300 rounded">
                  {history.length}
                </span>
              )}
            </a>
            <a
              href="#key"
              onClick={(e) => {
                e.preventDefault();
                forgetApiKey();
              }}
              className="hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              گۆڕینی کلیل
            </a>
            <a href="#features" className="hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0">
              تایبەتمەندییەکانی سۆرانی
            </a>
          </nav>

          {/* Zone 3: Primary actions */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              onClick={() => setIsGuideOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-teal-400" />
              <span>کام ڕێکخستن باشترە؟</span>
            </button>
            <button
              onClick={handleResetWorkspace}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm shadow-emerald-950"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>دەستپێکردنی نوێ</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main id="studio" className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 lg:p-8 flex flex-col gap-6">
        {/* Hero Introduction & Metadata */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-2 border-b border-slate-800/60">
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-white tracking-tight text-wrap-balance">
              شیکردنەوەی دەنگی کوردی بۆ تێکست (Sorani Kurdish Speech-to-Text)
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              دەنگ یان ڤیدیۆ بار بکە. بەرنامەکە دەنگی ڤیدیۆ جیا دەکاتەوە و بە Gemini 3.8 Flash دەیکات بە دەقی سۆرانی.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
            <span>شێوەزاری سۆرانی</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-emerald-400">{transcriptionModel}</span>
            <span aria-hidden="true">·</span>
            <span>ئەلفوبێی کوردی</span>
          </div>
        </div>

        {/* Studio Workspace Split Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Audio Input, Multi-Audio Queue & Model Settings (5 cols) */}
          <div className="lg:col-span-5 flex flex-col gap-5">
            {/* Input Switcher (Segmented Buttons) */}
            <div className="p-1.5 bg-slate-900/80 rounded-xl border border-slate-800 flex items-center gap-1">
              <button
                onClick={() => setActiveTab('file')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  activeTab === 'file'
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5 text-teal-400" />
                <span>دەنگ بۆ دەق</span>
              </button>
              <button
                onClick={() => setActiveTab('video')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  activeTab === 'video'
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Video className="w-3.5 h-3.5 text-violet-400" />
                <span>ڤیدیۆ بۆ دەق</span>
              </button>
              <button
                onClick={() => setActiveTab('mic')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                  activeTab === 'mic'
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                <span>تۆمارکردن لە مایکرۆفۆن</span>
              </button>
            </div>

            {/* Input Component */}
            {activeTab === 'mic' ? (
              <AudioRecorder onAudioReady={handleAudioFromMic} isProcessing={isAnyTranscribing} />
            ) : (
              <FileUploader
                onFilesReady={handleFilesFromUploader}
                isProcessing={isAnyTranscribing}
                queueCount={audioQueue.length}
                mediaKind={activeTab === 'video' ? 'video' : 'audio'}
              />
            )}

            {/* Quick Sample Button */}
            {activeTab !== 'video' && (
              <div className="flex items-center justify-between px-1 text-xs text-slate-400">
                <span>فایلی دەنگت ئامادە نییە؟</span>
                <button
                  onClick={handleLoadSample}
                  className="text-emerald-400 hover:text-emerald-300 font-medium underline underline-offset-4 cursor-pointer"
                >
                  زیادکردنی دەنگێکی نموونەیی بۆ لیستەکە
                </button>
              </div>
            )}

            {/* Multi-Audio Queue Panel (Separates each audio clearly and lets user transcribe one by one) */}
            {audioQueue.length > 0 && (
              <div className="p-4 bg-slate-900/70 rounded-xl border border-slate-800/90 flex flex-col gap-3">
                <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-100">
                    <ListMusic className="w-4 h-4 text-emerald-400" />
                    <span>لیستی دەنگە دیاریکراوەکان ({audioQueue.length} فایل)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-emerald-400">
                      {completedCount}/{audioQueue.length} تەواوبوو
                    </span>
                    <button
                      type="button"
                      onClick={handleResetWorkspace}
                      disabled={isAnyTranscribing}
                      className="text-[11px] text-rose-400 hover:text-rose-300 disabled:opacity-40 cursor-pointer"
                    >
                      سڕینەوەی هەمووی
                    </button>
                  </div>
                </div>

                {/* Queue Items List */}
                <div className="space-y-2 max-h-[290px] overflow-y-auto pl-1">
                  {audioQueue.map((item, idx) => {
                    const isSelected = activeItem?.id === item.id;
                    const itemWords = item.transcript.trim()
                      ? item.transcript.trim().split(/\s+/).length
                      : 0;
                    return (
                      <div
                        key={item.id}
                        onClick={() => setActiveAudioId(item.id)}
                        className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-2 ${
                          isSelected
                            ? 'bg-emerald-950/30 border-emerald-500/70 shadow-sm'
                            : 'bg-slate-950/70 border-slate-800/80 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`px-2 py-0.5 rounded-md text-xs font-mono font-bold shrink-0 ${
                                isSelected
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-slate-800 text-emerald-400'
                              }`}
                            >
                              #{idx + 1}
                            </span>
                            <span
                              className="text-xs font-semibold text-slate-100 truncate"
                              title={item.title}
                            >
                              {item.title}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {/* Individual "Transcribe This Audio" button */}
                            <button
                              type="button"
                              disabled={isAnyTranscribing}
                              onClick={(e) => {
                                e.stopPropagation();
                                transcribeSingleItemById(item.id);
                              }}
                              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                                item.status === 'completed'
                                  ? 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                              }`}
                            >
                              {item.status === 'transcribing' ? (
                                <>
                                  <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                  <span>شیدەکرێتەوە...</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-2.5 h-2.5 fill-current" />
                                  <span>
                                    {item.status === 'completed' ? 'دووبارە شیکردنەوە' : 'بیکە بە نووسین'}
                                  </span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isAnyTranscribing}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveQueueItem(item.id);
                              }}
                              className="p-1 text-slate-500 hover:text-rose-400 disabled:opacity-30 rounded transition-colors cursor-pointer"
                              title="سڕینەوەی ئەم دەنگە لە لیستەکە"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Status & Metadata Row */}
                        <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/60">
                          <div className="flex items-center gap-2">
                            {item.status === 'completed' && (
                              <span className="flex items-center gap-1 text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>تەواوبوو ({itemWords} وشە)</span>
                              </span>
                            )}
                            {item.status === 'transcribing' && (
                              <span className="text-amber-300 font-medium">
                                {item.chunkProgress?.phase === 'prepare'
                                  ? 'جیاکردنەوەی دەنگ...'
                                  : item.chunkProgress
                                  ? `بەشی ${item.chunkProgress.current} لە ${item.chunkProgress.total}...`
                                  : 'خەریکە دەکرێت بە نووسینی کوردی...'}
                              </span>
                            )}
                            {item.status === 'idle' && (
                              <span className="flex items-center gap-1 text-slate-400">
                                <Clock className="w-3 h-3 text-slate-500" />
                                <span>ئامادەیە بۆ شیکردنەوە</span>
                              </span>
                            )}
                            {item.status === 'error' && (
                              <span className="flex items-center gap-1 text-rose-400">
                                <AlertCircle className="w-3 h-3" />
                                <span>هەڵە ڕوویدا</span>
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 font-mono">
                            {item.duration > 0 && <span>{formatTime(item.duration)}</span>}
                            {item.elapsedMs && (
                              <span className="text-teal-400">
                                · {(item.elapsedMs / 1000).toFixed(1)}s
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Model & Output Configuration Panel */}
            <div className="p-4 bg-slate-900/60 rounded-xl border border-slate-800/80 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-emerald-400" />
                  <span>ڕێکخستنی Gemini 3.8 Flash</span>
                </span>
                <button
                  onClick={() => setIsGuideOpen(true)}
                  className="text-[11px] text-teal-400 hover:underline cursor-pointer flex items-center gap-1"
                >
                  <span>بەراورد</span>
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>

              {/* Thinking level controls */}
              <div className="grid grid-cols-2 gap-2">
                {TRANSCRIPTION_LEVELS.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={isAnyTranscribing}
                    onClick={() => setThinkingLevel(id)}
                    aria-pressed={thinkingLevel === id}
                    className={`p-2.5 rounded-lg border text-right transition-all cursor-pointer disabled:opacity-60 ${
                      thinkingLevel === id
                        ? 'border-emerald-500 bg-emerald-500/10 text-white'
                        : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span className="block font-mono text-xs font-semibold text-emerald-400">{id}</span>
                    <span className="block text-[11px] mt-0.5 text-slate-300">{label}</span>
                  </button>
                ))}
              </div>

              {/* Visible Guidance for LOW vs MEDIUM while testing */}
              <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800/80 space-y-2 text-xs leading-relaxed">
                <p className={thinkingLevel === 'LOW' ? 'text-slate-100' : 'text-slate-400'}>
                  <strong className="font-mono text-emerald-400">LOW:</strong> ئەگەر دەنگەکەت ڕوونە و خێراییت لا گرنگە: ڕێکخستنی LOW باشترە، چونکە کاتی چاوەڕوانی کەم دەکاتەوە و هەمان کوالێتیی نووسینەوە دەدات.
                </p>
                <p className={thinkingLevel === 'MEDIUM' ? 'text-slate-100' : 'text-slate-400'}>
                  <strong className="font-mono text-teal-400">MEDIUM:</strong> ئەگەر دەنگەکە ژاوەژاوی تێدایە، قسەکردنەکە خێرایە، یان بابەتێکی ئاڵۆزە: ڕێکخستنی MEDIUM باشترە چونکە مۆدێلەکە لە ڕێگەی واتای گشتیی ڕستەکەوە وشە ناڕوونەکان ڕاست دەکاتەوە.
                </p>
              </div>

              {/* Options Checkboxes & Custom Glossary */}
              <div className="flex flex-col gap-2.5 pt-2 border-t border-slate-800/60 text-xs">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeTimestamps}
                    onChange={(e) => setIncludeTimestamps(e.target.checked)}
                    className="rounded bg-slate-950 border-slate-700 text-emerald-500 focus:ring-emerald-500 w-3.5 h-3.5"
                  />
                  <span>دیاریکردنی کاتی قسەکردن و هاوکاتی دەنگ ([00:00])</span>
                </label>

                <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enableDiarization}
                    onChange={(e) => setEnableDiarization(e.target.checked)}
                    className="rounded bg-slate-950 border-slate-700 text-emerald-500 focus:ring-emerald-500 w-3.5 h-3.5"
                  />
                  <span>جیاکردنەوەی قسەکەران (قسەکەری ١، قسەکەری ٢...)</span>
                </label>

                <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enhanceAudio}
                    onChange={(e) => setEnhanceAudio(e.target.checked)}
                    className="rounded bg-slate-950 border-slate-700 text-emerald-500 focus:ring-emerald-500 w-3.5 h-3.5"
                  />
                  <span>فلتەری پاککردنەوەی ژاوەژاوی زۆر (تەنها بۆ دەنگی زۆر ژاوەژاودار)</span>
                </label>

                <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enableChunking}
                    onChange={(e) => setEnableChunking(e.target.checked)}
                    className="rounded bg-slate-950 border-slate-700 text-emerald-500 focus:ring-emerald-500 w-3.5 h-3.5"
                  />
                  <span>دابەشکردنی زیرەکی فایلە زۆر درێژەکان (+٢ خولەک)</span>
                </label>

                {/* Custom Kurdish Glossary Input */}
                <div className="pt-1.5 flex flex-col gap-1">
                  <label className="text-[11px] text-slate-400 font-medium">
                    فەرهەنگی تایبەت و وشەسازی (ناوی تایبەت، شار، یان زاراوە):
                  </label>
                  <input
                    type="text"
                    value={customGlossary}
                    onChange={(e) => setCustomGlossary(e.target.value)}
                    placeholder="نموونە: سلێمانی، پشدەر، هەڵەبجە، ناوی کۆمپانیا..."
                    className="w-full px-3 py-2 bg-slate-950/80 border border-slate-800 rounded-lg text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-emerald-500 font-kurdish"
                  />
                </div>
              </div>

              {/* Action Buttons: Single Active File & Sequential Batch */}
              <div className="flex flex-col gap-2">
                <button
                  onClick={() => activeItem && transcribeSingleItemById(activeItem.id)}
                  disabled={!activeItem || !activeItem.base64 || isAnyTranscribing}
                  className="w-full py-3 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:hover:bg-emerald-600 text-white rounded-xl text-sm font-semibold transition-all shadow-lg shadow-emerald-950/60 flex items-center justify-center gap-2 cursor-pointer"
                >
                  {activeItem?.status === 'transcribing' ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      <span>
                        {activeItem.chunkProgress?.phase === 'prepare'
                          ? 'جیاکردنەوەی دەنگ لە فایلەکە (FFmpeg)...'
                          : activeItem.chunkProgress
                          ? `شیکردنەوەی بەشی ${activeItem.chunkProgress.current} لە ${activeItem.chunkProgress.total}...`
                          : `خەریکی شیکردنەوەی فایلی #${activeItem.indexNumber}...`}
                      </span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-white" />
                      <span>
                        {activeItem
                          ? `شیکردنەوەی فایلی هەڵبژێردراو (#${activeItem.indexNumber})`
                          : 'دەستپێکردنی شیکردنەوە بۆ تێکست'}
                      </span>
                    </>
                  )}
                </button>

                {audioQueue.length > 1 && (
                  <button
                    type="button"
                    onClick={handleTranscribeAllSequentially}
                    disabled={isAnyTranscribing}
                    className="w-full py-2.5 px-4 bg-teal-600/20 hover:bg-teal-600/30 border border-teal-500/40 disabled:opacity-40 text-teal-200 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Layers className="w-4 h-4 text-teal-400" />
                    <span>
                      شیکردنەوەی هەموو دەنگەکان یەک بە دوای یەک ({audioQueue.length} فایل)
                    </span>
                  </button>
                )}
              </div>

              {activeItem?.elapsedMs && (
                <p role="status" className="text-xs text-slate-300">
                  کاتی شیکردنەوەی فایلی #{activeItem.indexNumber} ·{' '}
                  <bdi>{activeItem.thinkingLevel || thinkingLevel}</bdi> ·{' '}
                  <bdi>{(activeItem.elapsedMs / 1000).toFixed(2)}</bdi> چرکە
                </p>
              )}

              {activeItem?.error && (
                <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{activeItem.error}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Transcript Editor & Smart Tools (7 cols) */}
          <div className="lg:col-span-7 flex flex-col gap-5">
            <div className="min-h-[420px]">
              <TranscriptEditor
                transcript={activeItem?.transcript || ''}
                onUpdateTranscript={(t) => {
                  if (activeItem) handleUpdateItemTranscript(activeItem.id, t);
                }}
                onClear={() => {
                  if (activeItem) handleUpdateItemTranscript(activeItem.id, '');
                }}
                modelUsed={activeItem?.modelUsed || transcriptionModel}
                audioDuration={activeItem?.duration || 0}
                audioSourceUrl={activeItem?.base64 || null}
                title={activeItem?.title || 'تۆماری دەنگی نوێ'}
                queueItems={audioQueue}
                activeItemId={activeItem?.id || null}
                onSelectItem={(id) => setActiveAudioId(id)}
                onUpdateItemTranscript={handleUpdateItemTranscript}
                onTranscribeItem={(id) => transcribeSingleItemById(id)}
              />
            </div>

            {/* Smart Tools Strip (applies strictly to the active selected file's transcript) */}
            <AiToolsBar
              transcript={activeItem?.transcript || ''}
              onApplyPolishedText={(polished) => {
                if (activeItem) handleUpdateItemTranscript(activeItem.id, polished);
              }}
            />
          </div>
        </div>

        {/* Feature Highlights & Orthography Guidance */}
        <section id="features" className="mt-8 pt-8 border-t border-slate-800/80">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="p-4 bg-slate-900/40 rounded-xl border border-slate-800/80 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                <span>پاڵپشتیی ڕێنووسی ڕەسەنی کوردی</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                مۆدێلەکە بە تەواوی ئاشنایە بە پیتە تایبەتەکانی زمانی کوردی وەک (ڕ، ڵ، ڤ، ۆ، ێ، ە) و جیاوازی نێوان هـ و ە بە دروستی جێبەجێ دەکات.
              </p>
            </div>

            <div className="p-4 bg-slate-900/40 rounded-xl border border-slate-800/80 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-teal-400 text-xs font-semibold">
                <Sparkles className="w-4 h-4" />
                <span>جیاکردنەوەی چەندین دەنگ بێ تێکەڵبوون</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                دەتوانی چەندین فایلی دەنگی هەڵبژێریت و یەک بە یەک بیانکەیت بە نووسین لە تابی سەربەخۆدا بەبێ ئەوەی دەقەکانیان تێکەڵ ببن.
              </p>
            </div>

            <div className="p-4 bg-slate-900/40 rounded-xl border border-slate-800/80 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-sky-400 text-xs font-semibold">
                <Layers className="w-4 h-4" />
                <span>دابەزاندنی هەمووی لە یەک فایلدا یان بە تەنها</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                بە یەک کرتە هەموو دەقەکان بخەرە ناو یەک فایلی وۆرد (.doc) یان تێکست (.txt)، یاخود هەموویان بەیەک جار یان یەک بە یەک دابەزێنە.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-800/80 py-4 px-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <span>Dengbêj Studio · شیکردنەوەی دەنگی کوردی بە مۆدێلەکانی Gemini</span>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsGuideOpen(true)}
              className="hover:text-slate-300 transition-colors cursor-pointer"
            >
              ڕێبەری مۆدێلەکان
            </button>
            <span>·</span>
            <button
              onClick={() => setIsHistoryOpen(true)}
              className="hover:text-slate-300 transition-colors cursor-pointer"
            >
              مێژووی شیکراوەکان ({history.length})
            </button>
          </div>
        </div>
      </footer>

      {/* Models Guide Modal */}
      <ModelGuideModal
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        thinkingLevel={thinkingLevel}
        onSelectLevel={(level) => {
          setThinkingLevel(level);
          setIsGuideOpen(false);
        }}
      />

      {/* History Drawer */}
      <HistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        history={history}
        onSelectRecord={handleSelectFromHistory}
        onDeleteRecord={handleDeleteHistoryItem}
        onClearHistory={handleClearHistory}
      />
    </div>
  );
}
