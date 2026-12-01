import React, { useState, useRef, useMemo } from 'react';
import {
  Copy,
  Check,
  Download,
  FileText,
  Subtitles,
  Trash2,
  ZoomIn,
  ZoomOut,
  Play,
  Users,
  Edit3,
  Headphones,
  FileCode,
  FileSpreadsheet,
  Layers,
  FolderDown,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { AudioQueueItem } from '../types';

interface TranscriptEditorProps {
  transcript: string;
  onUpdateTranscript: (newText: string) => void;
  onClear: () => void;
  modelUsed?: string;
  audioDuration?: number;
  audioSourceUrl?: string | null;
  title?: string;
  queueItems?: AudioQueueItem[];
  activeItemId?: string | null;
  onSelectItem?: (id: string) => void;
  onUpdateItemTranscript?: (id: string, newText: string) => void;
  onTranscribeItem?: (id: string) => void;
}

interface ParsedSegment {
  id: number;
  rawLine: string;
  cleanText: string;
  speaker: string | null;
  startSec: number;
  endSec: number;
  timeLabel: string;
}

export const TranscriptEditor: React.FC<TranscriptEditorProps> = ({
  transcript,
  onUpdateTranscript,
  onClear,
  modelUsed = 'gemini-3.8-flash',
  audioDuration = 0,
  audioSourceUrl = null,
  title = 'دەقی تۆمارکراوی کوردی',
  queueItems = [],
  activeItemId = null,
  onSelectItem,
  onUpdateItemTranscript,
  onTranscribeItem,
}) => {
  const [copied, setCopied] = useState(false);
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState<number>(17);
  const [viewMode, setViewMode] = useState<'edit' | 'sync' | 'all_separated'>('edit');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [newSpeakerName, setNewSpeakerName] = useState<string>('');

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const wordCount = transcript.trim() ? transcript.trim().split(/\s+/).length : 0;
  const charCount = transcript.length;

  const completedQueueItems = useMemo(
    () => queueItems.filter((item) => item.transcript.trim().length > 0),
    [queueItems]
  );

  const activeQueueItem = useMemo(
    () => queueItems.find((item) => item.id === activeItemId) || null,
    [queueItems, activeItemId]
  );

  // Parse transcript into timed segments for Interactive Audio-Text Sync and accurate SRT/VTT export
  const segments = useMemo<ParsedSegment[]>(() => {
    const lines = transcript
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length === 0) return [];

    const fallbackChunkDur = audioDuration > 0 ? audioDuration / lines.length : 5;

    return lines.map((line, index) => {
      const rangeMatch = line.match(/^\[(\d{1,3}):(\d{2})\s*-\s*(\d{1,3}):(\d{2})\]\s*(.*)$/);
      const singleMatch = !rangeMatch ? line.match(/^\[(\d{1,3}):(\d{2})\]\s*(.*)$/) : null;

      let startSec = index * fallbackChunkDur;
      let endSec = (index + 1) * fallbackChunkDur;
      let remainder = line;

      if (rangeMatch) {
        startSec = parseInt(rangeMatch[1], 10) * 60 + parseInt(rangeMatch[2], 10);
        endSec = parseInt(rangeMatch[3], 10) * 60 + parseInt(rangeMatch[4], 10);
        if (endSec <= startSec) endSec = startSec + 4;
        remainder = rangeMatch[5] || '';
      } else if (singleMatch) {
        startSec = parseInt(singleMatch[1], 10) * 60 + parseInt(singleMatch[2], 10);
        endSec = startSec + fallbackChunkDur;
        remainder = singleMatch[3] || '';
      }

      let speaker: string | null = null;
      let cleanText = remainder;
      const speakerMatch = remainder.match(/^([^:]{2,25}):\s*(.*)$/);
      if (speakerMatch) {
        speaker = speakerMatch[1].trim();
        cleanText = speakerMatch[2].trim();
      }

      const formatMmSs = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
      };

      return {
        id: index,
        rawLine: line,
        cleanText: cleanText || remainder,
        speaker,
        startSec,
        endSec,
        timeLabel: `${formatMmSs(startSec)} - ${formatMmSs(endSec)}`,
      };
    });
  }, [transcript, audioDuration]);

  const detectedSpeakers = useMemo(() => {
    const found = new Set<string>();
    for (const seg of segments) {
      if (seg.speaker) {
        found.add(seg.speaker);
      }
    }
    return Array.from(found);
  }, [segments]);

  const handleRenameSpeaker = (oldLabel: string) => {
    const trimmed = newSpeakerName.trim();
    if (!trimmed) return;
    const escaped = oldLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const updated = transcript.replace(new RegExp(`${escaped}\\s*:`, 'g'), `${trimmed}:`);
    onUpdateTranscript(updated);
    setEditingSpeaker(null);
    setNewSpeakerName('');
  };

  const handleSeekAudio = (seconds: number) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = seconds;
    audioRef.current.play().catch(() => {});
  };

  const handleCopy = async () => {
    if (!transcript) return;
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleCopyCard = async (id: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCardId(id);
      setTimeout(() => setCopiedCardId(null), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const sanitizeFilename = (raw: string) =>
    raw.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '_').slice(0, 60) || 'kurdish_audio';

  // --- SINGLE FILE DOWNLOAD HELPERS ---
  const downloadSingleTextFile = (targetText = transcript, targetTitle = title) => {
    if (!targetText.trim()) return;
    const header = `ناونیشانی فایل: ${targetTitle}\n──────────────────────────────\n\n`;
    const blob = new Blob([header + targetText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(targetTitle)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatSubTime = (seconds: number, separator: ',' | '.') => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const millis = Math.floor((seconds % 1) * 1000);
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs
      .toString()
      .padStart(2, '0')}${separator}${millis.toString().padStart(3, '0')}`;
  };

  const downloadSingleSrtFile = () => {
    if (segments.length === 0) return;
    let srtContent = '';
    segments.forEach((seg, index) => {
      const caption = seg.speaker ? `${seg.speaker}: ${seg.cleanText}` : seg.cleanText;
      srtContent += `${index + 1}\n${formatSubTime(seg.startSec, ',')} --> ${formatSubTime(
        seg.endSec,
        ','
      )}\n${caption}\n\n`;
    });

    const blob = new Blob([srtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(title)}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadSingleVttFile = () => {
    if (segments.length === 0) return;
    let vttContent = 'WEBVTT\n\n';
    segments.forEach((seg, index) => {
      const caption = seg.speaker ? `<v ${seg.speaker}>${seg.cleanText}` : seg.cleanText;
      vttContent += `${index + 1}\n${formatSubTime(seg.startSec, '.')} --> ${formatSubTime(
        seg.endSec,
        '.'
      )}\n${caption}\n\n`;
    });

    const blob = new Blob([vttContent], { type: 'text/vtt;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(title)}.vtt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadSingleMarkdownFile = (targetText = transcript, targetTitle = title) => {
    if (!targetText.trim()) return;
    const dateStr = new Date().toLocaleDateString('ckb');
    const words = targetText.trim().split(/\s+/).length;
    const md = `# ${targetTitle}\n\n- **بەروار:** ${dateStr}\n- **مۆدێل:** \`${modelUsed}\`\n- **ژمارەی وشەکان:** ${words} وشە\n\n---\n\n${targetText}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(targetTitle)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadSingleWordDocFile = (targetText = transcript, targetTitle = title) => {
    if (!targetText.trim()) return;
    const dateStr = new Date().toLocaleDateString('ckb');
    const words = targetText.trim().split(/\s+/).length;
    const paragraphs = targetText
      .split('\n')
      .filter((l) => l.trim())
      .map(
        (line) =>
          `<p dir="rtl" style="font-family:'Vazirmatn','Arial',sans-serif;font-size:14pt;line-height:1.9;text-align:right;margin-bottom:10pt;">${line
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')}</p>`
      )
      .join('');

    const htmlDoc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" dir="rtl" lang="ckb">
<head><meta charset="utf-8"><title>${targetTitle}</title></head>
<body dir="rtl" style="font-family:'Vazirmatn','Arial',sans-serif;direction:rtl;text-align:right;padding:24pt;">
  <h1 dir="rtl" style="font-size:20pt;color:#065f46;margin-bottom:6pt;">${targetTitle}</h1>
  <p dir="rtl" style="font-size:10pt;color:#64748b;margin-bottom:18pt;">بەروار: ${dateStr} · مۆدێل: ${modelUsed} · ژمارەی وشە: ${words}</p>
  <hr style="border:none;border-top:1px solid #cbd5e1;margin-bottom:18pt;" />
  ${paragraphs}
</body></html>`;

    const blob = new Blob(['\ufeff', htmlDoc], {
      type: 'application/msword;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeFilename(targetTitle)}.doc`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- COMBINED ALL-IN-ONE FILE DOWNLOAD HELPERS ---
  const downloadCombinedTextFile = () => {
    if (completedQueueItems.length === 0) return;
    const dateStr = new Date().toLocaleDateString('ckb');
    const sections = completedQueueItems.map((item, idx) => {
      const words = item.transcript.trim().split(/\s+/).length;
      return `════════════════════════════════════════════════════════════
فایلی ژمارە (${idx + 1}): ${item.title}
ژمارەی وشە: ${words} وشە
════════════════════════════════════════════════════════════

${item.transcript.trim()}`;
    });

    const fullContent = `کۆکراوەی هەموو دەنگە شیکراوەکان · ستۆدیۆی دەنگبێژ
بەروار: ${dateStr} · کۆی فایلەکان: ${completedQueueItems.length} فایل

${sections.join('\n\n\n')}\n`;

    const blob = new Blob([fullContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Dengbej_All_${completedQueueItems.length}_Files_${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCombinedMarkdownFile = () => {
    if (completedQueueItems.length === 0) return;
    const dateStr = new Date().toLocaleDateString('ckb');
    const sections = completedQueueItems.map((item, idx) => {
      const words = item.transcript.trim().split(/\s+/).length;
      return `## فایلی ژمارە (${idx + 1}): ${item.title}\n- **ژمارەی وشەکان:** ${words} وشە\n\n${item.transcript.trim()}`;
    });

    const mdContent = `# کۆکراوەی هەموو دەنگە شیکراوەکان (${completedQueueItems.length} فایل)\n- **بەروار:** ${dateStr}\n- **مۆدێل:** \`${modelUsed}\`\n\n---\n\n${sections.join(
      '\n\n---\n\n'
    )}\n`;

    const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Dengbej_All_${completedQueueItems.length}_Files_${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCombinedWordDocFile = () => {
    if (completedQueueItems.length === 0) return;
    const dateStr = new Date().toLocaleDateString('ckb');

    const sectionsHtml = completedQueueItems
      .map((item, idx) => {
        const words = item.transcript.trim().split(/\s+/).length;
        const paragraphs = item.transcript
          .split('\n')
          .filter((l) => l.trim())
          .map(
            (line) =>
              `<p dir="rtl" style="font-family:'Vazirmatn','Arial',sans-serif;font-size:14pt;line-height:1.9;text-align:right;margin-bottom:8pt;">${line
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')}</p>`
          )
          .join('');

        return `<div dir="rtl" style="margin-bottom:28pt;padding:16pt;border:1px solid #cbd5e1;border-radius:8pt;background-color:#f8fafc;">
          <h2 dir="rtl" style="font-size:16pt;color:#065f46;margin-top:0;margin-bottom:4pt;">فایلی ژمارە (${
            idx + 1
          }): ${item.title}</h2>
          <p dir="rtl" style="font-size:10pt;color:#64748b;margin-top:0;margin-bottom:12pt;">ژمارەی وشەکان: ${words} وشە</p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin-bottom:12pt;" />
          ${paragraphs}
        </div>`;
      })
      .join('');

    const htmlDoc = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40" dir="rtl" lang="ckb">
<head><meta charset="utf-8"><title>کۆکراوەی هەموو دەنگەکان</title></head>
<body dir="rtl" style="font-family:'Vazirmatn','Arial',sans-serif;direction:rtl;text-align:right;padding:24pt;">
  <h1 dir="rtl" style="font-size:22pt;color:#065f46;margin-bottom:6pt;">کۆکراوەی هەموو دەنگە شیکراوەکان (${completedQueueItems.length} فایل)</h1>
  <p dir="rtl" style="font-size:11pt;color:#475569;margin-bottom:20pt;">بەروار: ${dateStr} · مۆدێل: ${modelUsed}</p>
  ${sectionsHtml}
</body></html>`;

    const blob = new Blob(['\ufeff', htmlDoc], {
      type: 'application/msword;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Dengbej_All_${completedQueueItems.length}_Files_${Date.now()}.doc`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- DOWNLOAD ALL AS SEPARATE FILES AT ONCE ---
  const downloadAllSeparateFilesAtOnce = (format: 'doc' | 'txt') => {
    if (completedQueueItems.length === 0) return;
    completedQueueItems.forEach((item, index) => {
      setTimeout(() => {
        const numberedTitle = `فایلی_${index + 1}_${item.title}`;
        if (format === 'doc') {
          downloadSingleWordDocFile(item.transcript, numberedTitle);
        } else {
          downloadSingleTextFile(item.transcript, numberedTitle);
        }
      }, index * 280);
    });
  };

  return (
    <div className="flex flex-col h-full bg-slate-900/60 rounded-xl border border-slate-800/80 overflow-hidden">
      {/* Multi-Audio Visual Separation Tabs Bar (shown when queue has items) */}
      {queueItems.length > 0 && (
        <div className="px-4 py-2.5 bg-slate-950/90 border-b border-slate-800/80 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-emerald-400" />
              <span>دەنگە جیاکراوەکان ({queueItems.length} فایل) — هەر دەنگێک لە تابێکی سەربەخۆدایە:</span>
            </span>

            {queueItems.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setViewMode((prev) => (prev === 'all_separated' ? 'edit' : 'all_separated'))
                }
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                  viewMode === 'all_separated'
                    ? 'bg-teal-500/20 border-teal-500/60 text-teal-200'
                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-600'
                }`}
              >
                <Layers className="w-3.5 h-3.5 text-teal-400" />
                <span>
                  {viewMode === 'all_separated'
                    ? 'گەڕانەوە بۆ دۆخی تاکە فایل'
                    : `بینینی هەر ${queueItems.length} دەنگەکە پێکەوە بە جیاکراوەیی`}
                </span>
              </button>
            )}
          </div>

          {/* Numbered File Selector Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {queueItems.map((item, idx) => {
              const isSelected = item.id === activeItemId && viewMode !== 'all_separated';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (onSelectItem) onSelectItem(item.id);
                    if (viewMode === 'all_separated') setViewMode('edit');
                  }}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-all shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-600/20 border-emerald-500 text-white shadow-sm'
                      : 'bg-slate-900/90 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <span
                    className={`px-1.5 py-0.2 rounded text-[11px] font-mono font-bold ${
                      isSelected
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800 text-emerald-400'
                    }`}
                  >
                    #{idx + 1}
                  </span>
                  <span className="max-w-[140px] truncate">{item.title}</span>
                  {item.status === 'completed' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  )}
                  {item.status === 'transcribing' && (
                    <span className="w-3 h-3 border-2 border-amber-400/30 border-t-amber-400 rounded-full animate-spin shrink-0" />
                  )}
                  {item.status === 'error' && (
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  )}
                  {item.status === 'idle' && (
                    <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Batch Export Banner (Save All into 1 Combined File OR Download All at Once OR Single File) */}
      {completedQueueItems.length > 0 && (
        <div className="px-4 py-2.5 bg-emerald-950/25 border-b border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-emerald-200">
            <FolderDown className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <strong>{completedQueueItems.length}</strong> فایلی کراو بە نووسین ئامادەیە بۆ خەزنکردن:
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Option 1: Put ALL files into ONE combined file */}
            <div className="relative group">
              <button
                type="button"
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer shadow-sm"
              >
                <FolderDown className="w-3.5 h-3.5" />
                <span>هەمووی لە یەک فایلدا دابەزێنە ({completedQueueItems.length})</span>
              </button>
              <div className="absolute left-0 top-full pt-1 w-60 z-30 hidden group-hover:block">
                <div className="bg-slate-900 border border-emerald-500/40 rounded-xl shadow-2xl py-1.5">
                  <div className="px-3 py-1 text-[11px] font-semibold text-emerald-400 border-b border-slate-800">
                    کۆکردنەوەی هەموو دەقەکان لە یەک فایلدا:
                  </div>
                  <button
                    type="button"
                    onClick={downloadCombinedWordDocFile}
                    className="w-full text-right px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>هەمووی لە یەک فایلی وۆرد (.doc)</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadCombinedTextFile}
                    className="w-full text-right px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                    <span>هەمووی لە یەک فایلی تێکست (.txt)</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadCombinedMarkdownFile}
                    className="w-full text-right px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <FileCode className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                    <span>هەمووی لە یەک فایلی مارکداون (.md)</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Option 2: Download ALL separate files at once with 1 click */}
            {completedQueueItems.length > 1 && (
              <div className="relative group">
                <button
                  type="button"
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600/80 hover:bg-teal-600 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>دابەزاندنی هەمووی بە جیا بە یەک جار</span>
                </button>
                <div className="absolute left-0 top-full pt-1 w-60 z-30 hidden group-hover:block">
                  <div className="bg-slate-900 border border-teal-500/40 rounded-xl shadow-2xl py-1.5">
                    <div className="px-3 py-1 text-[11px] font-semibold text-teal-400 border-b border-slate-800">
                      دابەزاندنی هەر فایلێک بە جیا بە یەک کرتە:
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadAllSeparateFilesAtOnce('doc')}
                      className="w-full text-right px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>هەمووی بە جیا وەک فایلی وۆرد (.doc)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadAllSeparateFilesAtOnce('txt')}
                      className="w-full text-right px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      <span>هەمووی بە جیا وەک فایلی تێکست (.txt)</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Top Bar inside Editor for Current Active File */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-950/70 border-b border-slate-800/80">
        <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
          {activeQueueItem && (
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono font-bold text-[11px] shrink-0">
              فایلی #{activeQueueItem.indexNumber}
            </span>
          )}
          <span className="font-semibold text-slate-200 truncate max-w-[200px]" title={title}>
            {title}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums shrink-0">{wordCount} وشە</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums shrink-0">{charCount} پیت</span>
        </div>

        {/* Action Controls for Current File */}
        <div className="flex flex-wrap items-center gap-1.5">
          {transcript.trim().length > 0 && (
            <div className="flex items-center bg-slate-800/70 rounded-lg p-0.5 border border-slate-700/60 ml-1">
              <button
                type="button"
                onClick={() => setViewMode('edit')}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  viewMode === 'edit'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                <span>دەستکاری</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('sync')}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  viewMode === 'sync'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="کرتە لەسەر هەر ڕستەیەک بکە بۆ بیستنی ئەو بەشەی دەنگەکە"
              >
                <Headphones className="w-3 h-3" />
                <span>هاوکاتی دەنگ</span>
              </button>
            </div>
          )}

          {/* Font Resizer */}
          <div className="flex items-center bg-slate-800/60 rounded-lg p-0.5 border border-slate-700/60 ml-1">
            <button
              onClick={() => setFontSize((s) => Math.max(14, s - 1))}
              className="p-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              title="بچووککردنەوەی قەبارەی دەق"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono tabular-nums px-1.5 text-slate-300">
              {fontSize}px
            </span>
            <button
              onClick={() => setFontSize((s) => Math.min(26, s + 1))}
              className="p-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              title="گەورەکردنی قەبارەی دەق"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={handleCopy}
            disabled={!transcript}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            title="کۆپیکردنی دەقی ئەم فایلە"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'کۆپیکرا!' : 'کۆپی'}</span>
          </button>

          {/* Option 3: Download THIS single file alone */}
          <div className="relative group">
            <button
              disabled={!transcript}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>دابەزاندن بە تەنها</span>
            </button>
            {transcript && (
              <div className="absolute left-0 top-full pt-1 w-52 z-20 hidden group-hover:block">
                <div className="bg-slate-900 border border-slate-700 rounded-lg shadow-xl py-1">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400 border-b border-slate-800">
                    دابەزاندنی ئەم فایلە بە تەنها:
                  </div>
                  <button
                    onClick={() => downloadSingleWordDocFile()}
                    className="w-full text-right px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                    <span>فایلی وۆرد (.doc)</span>
                  </button>
                  <button
                    onClick={() => downloadSingleTextFile()}
                    className="w-full text-right px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    <span>فایلی تێکست (.txt)</span>
                  </button>
                  <button
                    onClick={() => downloadSingleMarkdownFile()}
                    className="w-full text-right px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <FileCode className="w-3.5 h-3.5 text-teal-400" />
                    <span>ڕاپۆرتی مارکداون (.md)</span>
                  </button>
                  <button
                    onClick={downloadSingleSrtFile}
                    className="w-full text-right px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Subtitles className="w-3.5 h-3.5 text-sky-400" />
                    <span>ژێرنووسی ڤیدیۆ (.srt)</span>
                  </button>
                  <button
                    onClick={downloadSingleVttFile}
                    className="w-full text-right px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white flex items-center gap-2 cursor-pointer"
                  >
                    <Subtitles className="w-3.5 h-3.5 text-amber-400" />
                    <span>ژێرنووسی وێب (.vtt)</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={onClear}
            disabled={!transcript}
            className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 disabled:opacity-30 rounded-lg transition-colors cursor-pointer"
            title="پاککردنەوەی دەقی ئەم فایلە"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Speaker Diarization Renaming Bar */}
      {detectedSpeakers.length > 0 && viewMode !== 'all_separated' && (
        <div className="px-4 py-2 bg-slate-950/50 border-b border-slate-800/70 flex flex-wrap items-center gap-2 text-xs">
          <span className="flex items-center gap-1.5 text-teal-400 font-medium">
            <Users className="w-3.5 h-3.5" />
            <span>قسەکەرە ناسراوەکان (کرتە بکە بۆ گۆڕینی ناو):</span>
          </span>
          {detectedSpeakers.map((spk) => (
            <div key={spk} className="flex items-center gap-1">
              {editingSpeaker === spk ? (
                <div className="flex items-center gap-1 bg-slate-900 border border-emerald-500/60 rounded-lg px-2 py-0.5">
                  <input
                    type="text"
                    value={newSpeakerName}
                    onChange={(e) => setNewSpeakerName(e.target.value)}
                    placeholder="ناوی کەسەکە..."
                    className="w-24 bg-transparent text-xs text-white outline-none font-kurdish"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRenameSpeaker(spk);
                      if (e.key === 'Escape') setEditingSpeaker(null);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => handleRenameSpeaker(spk)}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold px-1 cursor-pointer"
                  >
                    گۆڕین
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSpeaker(spk);
                    setNewSpeakerName(spk);
                  }}
                  className="px-2 py-0.5 bg-slate-800/80 hover:bg-slate-700 text-slate-200 rounded border border-slate-700 text-[11px] transition-colors cursor-pointer"
                >
                  {spk}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Synced Audio Player Bar for Active Item */}
      {audioSourceUrl && viewMode !== 'all_separated' && (
        <div className="px-4 py-2 bg-slate-950/60 border-b border-slate-800/70 flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>گوێگرتن لە دەنگی ئەم فایلە ({title}):</span>
            <span className="font-mono tabular-nums text-emerald-400">
              {Math.floor(currentTime / 60).toString().padStart(2, '0')}:
              {Math.floor(currentTime % 60).toString().padStart(2, '0')}
            </span>
          </div>
          <audio
            ref={audioRef}
            src={audioSourceUrl}
            controls
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            className="w-full h-8 accent-emerald-500 rounded"
          />
        </div>
      )}

      {/* Main Content Area: 1) All Separated Cards View, 2) Focused Edit View, or 3) Sync View */}
      {viewMode === 'all_separated' && queueItems.length > 0 ? (
        <div className="flex-1 p-4 space-y-4 overflow-y-auto max-h-[540px]" dir="rtl">
          {queueItems.map((item, idx) => {
            const itemWords = item.transcript.trim()
              ? item.transcript.trim().split(/\s+/).length
              : 0;
            return (
              <div
                key={item.id}
                className={`rounded-xl border transition-all overflow-hidden ${
                  item.id === activeItemId
                    ? 'border-emerald-500/60 bg-slate-950/90 shadow-lg shadow-emerald-950/30'
                    : 'border-slate-800 bg-slate-950/60'
                }`}
              >
                {/* Card Header separating each file clearly */}
                <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-mono text-xs font-bold">
                      فایلی #{idx + 1}
                    </span>
                    <span className="text-xs font-bold text-white">{item.title}</span>
                    <span className="text-[11px] font-mono text-slate-400">({itemWords} وشە)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.status !== 'transcribing' && onTranscribeItem && (
                      <button
                        type="button"
                        onClick={() => onTranscribeItem(item.id)}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-white" />
                        <span>{item.transcript ? 'شیکردنەوە لە سەرەتاوە' : 'بیکە بە نووسین'}</span>
                      </button>
                    )}

                    {item.status === 'transcribing' && (
                      <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 text-[11px] font-medium">
                        <span className="w-3 h-3 border-2 border-amber-300/30 border-t-amber-300 rounded-full animate-spin" />
                        <span>خەریکە شیدەکرێتەوە...</span>
                      </span>
                    )}

                    {item.transcript && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCopyCard(item.id, item.transcript)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] transition-colors cursor-pointer"
                        >
                          {copiedCardId === item.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedCardId === item.id ? 'کۆپیکرا' : 'کۆپی'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadSingleWordDocFile(
                              item.transcript,
                              `فایلی_${idx + 1}_${item.title}`
                            )
                          }
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 text-[11px] transition-colors cursor-pointer"
                          title="دابەزاندنی ئەم فایلە بە تەنها وەک Word"
                        >
                          <Download className="w-3 h-3" />
                          <span>وۆرد (.doc)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadSingleTextFile(
                              item.transcript,
                              `فایلی_${idx + 1}_${item.title}`
                            )
                          }
                          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] transition-colors cursor-pointer"
                          title="دابەزاندنی ئەم فایلە بە تەنها وەک Text"
                        >
                          <FileText className="w-3 h-3" />
                          <span>تێکست (.txt)</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Isolated Audio & Transcript Body for this specific item */}
                <div className="p-3 space-y-2">
                  <audio
                    src={item.base64}
                    controls
                    className="w-full h-7 accent-emerald-500 rounded"
                  />
                  {item.error && (
                    <div className="p-2 rounded bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs">
                      {item.error}
                    </div>
                  )}
                  <textarea
                    value={item.transcript}
                    onChange={(e) => {
                      if (onUpdateItemTranscript) {
                        onUpdateItemTranscript(item.id, e.target.value);
                      }
                    }}
                    placeholder={`دەقی فایلی #${idx + 1} (${item.title}) لێرە دەردەکەوێت... کرتە لە «بیکە بە نووسین» بکە.`}
                    dir="rtl"
                    style={{ fontSize: `${fontSize}px`, lineHeight: 1.8 }}
                    className="w-full min-h-[120px] p-2 bg-slate-900/50 rounded-lg border border-slate-800/80 text-slate-100 placeholder:text-slate-600 resize-y outline-none focus:border-emerald-500/50 font-kurdish leading-relaxed"
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === 'edit' || segments.length === 0 ? (
        <div className="relative flex-1 p-4">
          <textarea
            value={transcript}
            onChange={(e) => onUpdateTranscript(e.target.value)}
            placeholder="دەقی نووسراوی کوردی بۆ ئەم فایلە لێرە دەردەکەوێت دوای شیکردنەوەی دەنگ..."
            dir="rtl"
            style={{ fontSize: `${fontSize}px`, lineHeight: 1.8 }}
            className="w-full h-full min-h-[280px] bg-transparent text-slate-100 placeholder:text-slate-600 resize-none outline-none font-kurdish tracking-wide border-0 focus:ring-0 leading-relaxed"
          />
        </div>
      ) : (
        <div
          dir="rtl"
          className="flex-1 p-4 space-y-2 overflow-y-auto max-h-[420px]"
          style={{ fontSize: `${fontSize}px` }}
        >
          {segments.map((seg) => {
            const isActive =
              currentTime >= seg.startSec && currentTime < seg.endSec && currentTime > 0;
            return (
              <div
                key={seg.id}
                onClick={() => handleSeekAudio(seg.startSec)}
                className={`p-3 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-3 ${
                  isActive
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-white shadow-sm'
                    : 'bg-slate-950/50 border-slate-800/70 hover:border-slate-700 text-slate-200'
                }`}
              >
                <div className="flex-1 leading-relaxed">
                  {seg.speaker && (
                    <span className="inline-block ml-2 text-xs font-bold text-teal-400">
                      {seg.speaker}:
                    </span>
                  )}
                  <span>{seg.cleanText}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSeekAudio(seg.startSec);
                  }}
                  className="shrink-0 flex items-center gap-1 px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] font-mono tabular-nums text-emerald-400 hover:bg-slate-800"
                  title="لێدان لەم چرکەیەوە"
                >
                  <Play className="w-2.5 h-2.5 fill-emerald-400" />
                  <span>{seg.timeLabel}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Status strip */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-950/40 border-t border-slate-800/60 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span>مۆدێلی شیکەرەوە:</span>
          <span className="font-mono text-emerald-400">{modelUsed}</span>
        </div>
        <span className="text-[11px] text-slate-500">
          {viewMode === 'all_separated'
            ? 'هەر فایلێک لە کارتی تایبەت بە خۆی جیاکراوەتەوە و تێکەڵ نابێت'
            : viewMode === 'sync'
            ? 'کرتە لەسەر هەر دێڕێک بکە بۆ بازدان بۆ کاتی دەنگەکە'
            : 'دەتوانی ئەم فایلە بە تەنها یان هەموو فایلەکان پێکەوە لە یەک فایلدا دابەزێنیت'}
        </span>
      </div>
    </div>
  );
};
