export interface TranscriptionRecord {
  id: string;
  createdAt: string;
  title: string;
  duration: number; // in seconds
  text: string;
  model: string;
  dialect: string;
  wordCount: number;
  charCount: number;
  summary?: string;
  translationEn?: string;
}

export interface AudioQueueItem {
  id: string;
  indexNumber: number;
  title: string;
  base64: string;
  mimeType: string;
  duration: number;
  fileSize?: number;
  serverFileId?: string; // large files kept on the local server (no base64 in memory)
  status: 'idle' | 'transcribing' | 'completed' | 'error';
  transcript: string;
  error: string | null;
  modelUsed: string;
  thinkingLevel?: 'LOW' | 'MEDIUM';
  elapsedMs?: number | null;
  chunkProgress?: { current: number; total: number; phase?: 'prepare' | 'transcribe' } | null;
}

export type AudioInputMode = 'mic' | 'file';

export type ProcessingStatus =
  | 'idle'
  | 'recording'
  | 'paused'
  | 'transcribing'
  | 'analyzing'
  | 'completed'
  | 'error';
