import React, { useState, useRef } from 'react';
import { UploadCloud, FileAudio, FileVideo, Plus, AlertCircle, CheckCircle2 } from 'lucide-react';

export interface UploadedAudioPayload {
  file: File;
  base64: string;
  mimeType: string;
  duration: number;
  serverFileId?: string;
}

// Streams the file to the local server (no base64, no size limit) and reports progress.
function uploadToLocalServer(file: File, onProgress: (pct: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && data.fileId) resolve(data.fileId);
        else reject(new Error(data.error || `بارکردنی فایل سەرکەوتوو نەبوو (HTTP ${xhr.status})`));
      } catch {
        reject(new Error(`بارکردنی فایل سەرکەوتوو نەبوو (HTTP ${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error('پەیوەندی لەگەڵ بەرنامەکە پچڕا لە کاتی بارکردندا.'));
    xhr.send(file);
  });
}

const toKurdishDigits = (n: number | string) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

interface FileUploaderProps {
  onFileReady?: (file: File, base64: string, mimeType: string, duration: number) => void;
  onFilesReady?: (items: UploadedAudioPayload[]) => void;
  isProcessing: boolean;
  queueCount?: number;
  mediaKind?: 'audio' | 'video';
}

export const FileUploader: React.FC<FileUploaderProps> = ({
  onFileReady,
  onFilesReady,
  isProcessing,
  queueCount = 0,
  mediaKind = 'audio',
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [lastAddedCount, setLastAddedCount] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const validTypes = [
    'audio/mp3',
    'audio/mpeg',
    'audio/wav',
    'audio/x-wav',
    'audio/webm',
    'audio/ogg',
    'audio/m4a',
    'audio/x-m4a',
    'audio/flac',
    'audio/aac',
    'video/webm',
    'video/mp4',
    'video/quicktime',
    'video/x-matroska',
    'video/x-msvideo',
  ];

  const readSingleFile = (file: File): Promise<UploadedAudioPayload> => {
    return new Promise((resolve, reject) => {
      const isSupportedMedia =
        validTypes.includes(file.type) ||
        /\.(mp3|wav|m4a|webm|ogg|opus|flac|aac|wma|amr|mp4|mov|mkv|avi|m4v|3gp|mts|wmv)$/i.test(file.name);

      if (!isSupportedMedia) {
        reject(
          new Error(
            `فایلی "${file.name}" پاڵپشتی ناکرێت. فایلی دەنگ یان ڤیدیۆ هەڵبژێرە (MP3, WAV, M4A, MP4, MOV, WebM, MKV).`
          )
        );
        return;
      }

      const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|mkv|avi|m4v|3gp|mts|wmv)$/i.test(file.name);
      if (mediaKind === 'video' && !isVideo) {
        reject(new Error(`فایلی "${file.name}" ڤیدیۆ نییە.`));
        return;
      }
      if (mediaKind === 'audio' && isVideo) {
        reject(new Error(`فایلی "${file.name}" ڤیدیۆیە. بەشی «ڤیدیۆ بۆ دەق» هەڵبژێرە.`));
        return;
      }
      // No size limit: the file is streamed to the local server and cut into small audio chunks there.
      const objectUrl = URL.createObjectURL(file);
      const media = isVideo ? document.createElement('video') : new Audio();
      media.preload = 'metadata';
      media.src = objectUrl;
      let finished = false;

      const finishWithDuration = (dur: number) => {
        if (finished) return;
        finished = true;
        URL.revokeObjectURL(objectUrl);
        media.removeAttribute('src');
        uploadToLocalServer(file, (pct) =>
          setUploadStatus(`بارکردنی «${file.name}» … ${toKurdishDigits(pct)}٪`)
        )
          .then((fileId) =>
            resolve({
              file,
              base64: `/api/media/${fileId}`,
              mimeType: file.type || (isVideo ? 'video/mp4' : 'audio/mpeg'),
              duration: dur,
              serverFileId: fileId,
            })
          )
          .catch((err) => reject(new Error(`«${file.name}»: ${err?.message || 'بارکردن سەرکەوتوو نەبوو'}`)));
      };
      setTimeout(() => finishWithDuration(0), 8000);

      media.onloadedmetadata = () => {
        const dur =
          Number.isFinite(media.duration) && media.duration > 0 ? Math.round(media.duration) : 0;
        finishWithDuration(dur);
      };

      media.onerror = () => {
        finishWithDuration(0);
      };
    });
  };

  const processFileList = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setErrorMessage(null);
    setIsReadingFiles(true);

    const loadedItems: UploadedAudioPayload[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        const item = await readSingleFile(file);
        loadedItems.push(item);
      } catch (err: any) {
        errors.push(err?.message || `هەڵە لە بارکردنی ${file.name}`);
      }
    }

    setIsReadingFiles(false);
    setUploadStatus(null);

    if (errors.length > 0) {
      setErrorMessage(errors.join(' · '));
    }

    if (loadedItems.length > 0) {
      setLastAddedCount(loadedItems.length);
      if (onFilesReady) {
        onFilesReady(loadedItems);
      } else if (onFileReady) {
        for (const item of loadedItems) {
          onFileReady(item.file, item.base64, item.mimeType, item.duration);
        }
      }
    }

    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFileList(e.dataTransfer.files);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFileList(e.target.files);
    }
  };

  return (
    <div className="flex flex-col p-5 bg-slate-900/60 rounded-xl border border-slate-800/80 gap-3">
      {errorMessage && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
        onClick={() => !isProcessing && !isReadingFiles && inputRef.current?.click()}
        className={`flex flex-col items-center justify-center p-6 border-2 border-dashed rounded-xl cursor-pointer transition-all text-center ${
          dragActive
            ? 'border-emerald-500 bg-emerald-500/10'
            : 'border-slate-800 hover:border-emerald-500/50 bg-slate-950/40 hover:bg-slate-950/70'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={
            mediaKind === 'video'
              ? 'video/*,.mp4,.mov,.webm,.mkv,.avi,.m4v,.3gp,.mts,.wmv'
              : 'audio/*,.mp3,.wav,.m4a,.webm,.ogg,.opus,.flac,.aac,.wma,.amr'
          }
          onChange={handleChange}
          className="hidden"
          disabled={isProcessing || isReadingFiles}
        />
        <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-full mb-2.5 text-emerald-400">
          {queueCount > 0 ? <Plus className="w-6 h-6" /> : <UploadCloud className="w-6 h-6" />}
        </div>
        <p className="text-sm font-semibold text-slate-100 mb-1">
          {isReadingFiles && uploadStatus
            ? uploadStatus
            : isReadingFiles
            ? `خەریکی ئامادەکردنی فایلی ${mediaKind === 'video' ? 'ڤیدیۆ' : 'دەنگ'}یە...`
            : queueCount > 0
            ? `زیادکردنی فایلی ${mediaKind === 'video' ? 'ڤیدیۆ' : 'دەنگ'}ی تر بۆ ناو لیستەکە`
            : `فایلی ${mediaKind === 'video' ? 'ڤیدیۆ' : 'دەنگ'} لێرە دابنێ یان کرتە بکە`}
        </p>
        <p className="text-xs text-slate-400">
          {mediaKind === 'video'
            ? 'MP4, MOV, WebM, MKV, AVI · بێ سنووری قەبارە · دەنگەکە خۆکارانە جیا دەکرێتەوە و بەش بەش دەکرێت'
            : 'MP3, WAV, M4A, WebM, OGG, FLAC · بێ سنووری قەبارە'}
        </p>
      </div>

      {lastAddedCount > 0 && queueCount > 0 && (
        <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              کۆی <strong>{queueCount}</strong> فایل لە لیستەکەدا ئامادەن بۆ گۆڕین بۆ دەق
            </span>
          </div>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={isProcessing}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-200 font-medium transition-colors cursor-pointer"
          >
            {mediaKind === 'video' ? <FileVideo className="w-3.5 h-3.5" /> : <FileAudio className="w-3.5 h-3.5" />}
            <span>زیادکردنی زیاتر</span>
          </button>
        </div>
      )}
    </div>
  );
};
