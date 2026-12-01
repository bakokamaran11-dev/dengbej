import express from 'express';
import dotenv from 'dotenv';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

dotenv.config();

const app = express();
const httpServer = createServer(app);
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
type KeyStore = { load: () => string; save: (key: string) => void; clear: () => void };
const keyStore: KeyStore | undefined = (globalThis as any).__dengbejKeyStore;
let runtimeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
if (!runtimeApiKey && keyStore) {
  try { runtimeApiKey = keyStore.load() || ''; } catch { runtimeApiKey = ''; }
}

// ---------- Logging (real errors go to a file so problems can be diagnosed) ----------
const LOG_DIR = process.env.DENGBEJ_LOG_DIR || path.join(os.tmpdir(), 'dengbej-logs');
try { mkdirSync(LOG_DIR, { recursive: true }); } catch {}
const LOG_FILE = path.join(LOG_DIR, 'dengbej.log');
export function logLine(...parts: unknown[]) {
  const line = `[${new Date().toISOString()}] ` + parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  try { appendFileSync(LOG_FILE, line + '\n', 'utf8'); } catch {}
}

// Turns any Gemini / ffmpeg error into a readable Kurdish message + the original detail.
function describeError(error: any): { status: number; message: string } {
  const status = Number(error?.status) || 0;
  let raw = String(error?.message || error || '');
  // @google/genai puts the JSON error body inside the message
  try {
    const jsonStart = raw.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(raw.slice(jsonStart));
      raw = parsed?.error?.message || raw;
    }
  } catch {}
  raw = raw.slice(0, 400);
  const lower = raw.toLowerCase();
  if (error?.code === 'ENOENT' && String(error?.path || error?.spawnfile || '').toLowerCase().includes('ff')) {
    return { status: 500, message: 'FFmpeg نەدۆزرایەوە. FFmpeg دابمەزرێنە (winget install Gyan.FFmpeg) و بەرنامەکە دووبارە بکەرەوە.' };
  }
  if (raw === 'MODEL_TIMEOUT') return { status: 504, message: 'Gemini لە ماوەی ٣ خولەکدا وەڵامی نەدایەوە. دووبارە هەوڵ بدەوە.' };
  if (lower.includes('api key not valid') || lower.includes('api_key_invalid') || lower.includes('permission denied') && lower.includes('key')) {
    return { status: 401, message: 'کلیلی API دروست نییە یان کار ناکات. کلیلێکی نوێ لە Google AI Studio وەربگرە و لە «گۆڕینی کلیل» دایبنێ.' };
  }
  if (status === 429 || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return { status: 429, message: 'سنووری بەکارهێنانی Gemini پڕ بووە (Free tier). چەند خولەکێک چاوەڕێ بکە و دووبارە هەوڵ بدەوە. — ' + raw };
  }
  if (status === 404 || status === 403) {
    return { status: 400, message: 'مۆدێلەکە بۆ ئەم کلیلە بەردەست نییە. — ' + raw };
  }
  if (status === 503 || status === 500) {
    return { status: 503, message: 'سێرڤەری Gemini ئێستا قەرەباڵغە. دواتر هەوڵ بدەوە. — ' + raw };
  }
  if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('econnreset') || lower.includes('etimedout')) {
    return { status: 502, message: 'پەیوەندی ئینتەرنێت بە Google سەرکەوتوو نەبوو. ئینتەرنێت بپشکنە.' };
  }
  return { status: status >= 400 && status < 600 ? status : 500, message: 'هەڵە: ' + (raw || 'نەزانراو') };
}

// Increase payload limit for base64 audio data
app.use(express.json({ limit: '180mb' }));
app.use(express.urlencoded({ extended: true, limit: '180mb' }));

app.get('/api/config', (_req, res) => {
  res.json({ configured: Boolean(runtimeApiKey) });
});

app.post('/api/config', (req, res) => {
  const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  if (!apiKey || apiKey.length < 20 || apiKey.length > 200) {
    return res.status(400).json({ error: 'کلیلی API دروست نییە.' });
  }
  runtimeApiKey = apiKey;
  if (req.body?.remember !== false && keyStore) {
    try { keyStore.save(apiKey); } catch (e) { logLine('key save failed', String(e)); }
  }
  return res.json({ configured: true });
});

app.delete('/api/config', (_req, res) => {
  runtimeApiKey = '';
  try { keyStore?.clear(); } catch {}
  res.json({ configured: false });
});

// Shared Gemini client with v1beta and telemetry header
const getGeminiClient = () => {
  const apiKey = runtimeApiKey;
  if (!apiKey) {
    throw new Error('کلیلی Gemini دانەنراوە. لە «گۆڕینی کلیل» کلیلەکەت دابنێ.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
    },
  });
};

// Track models that hit quota/timeout so subsequent requests skip them immediately
const modelCooldownUntil = new Map<string, number>();

// ---------- FFmpeg ----------
function resolveTool(name: 'ffmpeg' | 'ffprobe'): string {
  const envPath = name === 'ffmpeg' ? process.env.DENGBEJ_FFMPEG_PATH : process.env.DENGBEJ_FFPROBE_PATH;
  if (envPath && existsSync(envPath)) return envPath;
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates = [
    process.env.DENGBEJ_APP_ROOT ? path.join(process.env.DENGBEJ_APP_ROOT, '..', 'ffmpeg', exe) : '',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exe) : '',
    'C:\\ffmpeg\\bin\\' + exe,
    'C:\\Program Files\\ffmpeg\\bin\\' + exe,
  ].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  return name; // fall back to PATH
}

function runTool(tool: 'ffmpeg' | 'ffprobe', args: string[], timeoutMs = 30 * 60 * 1000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveTool(tool), args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); if (stdout.length > 4e6) stdout = stdout.slice(-2e6); });
    child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 4e6) stderr = stderr.slice(-2e6); });
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${tool} timeout`)); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${tool} failed (code ${code}): ${stderr.split('\n').filter(Boolean).slice(-3).join(' | ')}`));
    });
  });
}

// ---------- Large media: stream upload → ffmpeg → chunks (no size limit) ----------
const MEDIA_ROOT = path.join(os.tmpdir(), 'dengbej-media');
try { mkdirSync(MEDIA_ROOT, { recursive: true }); } catch {}
type MediaEntry = {
  dir: string;
  input: string;
  name: string;
  mime: string;
  duration: number;
  chunks: { index: number; start: number; end: number; file: string }[];
};
const mediaStore = new Map<string, MediaEntry>();

app.post('/api/upload', (req: any, res: any) => {
  const id = randomUUID();
  const dir = path.join(MEDIA_ROOT, id);
  mkdirSync(dir, { recursive: true });
  const name = String(req.query?.name || 'media').slice(0, 200);
  const ext = (path.extname(name) || '.bin').replace(/[^.a-z0-9]/gi, '').slice(0, 8);
  const input = path.join(dir, 'input' + ext);
  const out = createWriteStream(input);
  req.pipe(out);
  out.on('finish', async () => {
    const size = (await stat(input).catch(() => ({ size: 0 }))).size;
    mediaStore.set(id, { dir, input, name, mime: String(req.headers['content-type'] || 'application/octet-stream'), duration: 0, chunks: [] });
    logLine('upload ok', name, size);
    res.json({ fileId: id, size });
  });
  out.on('error', (err) => {
    logLine('upload failed', name, String(err));
    res.status(500).json({ error: 'نووسینی فایل سەرکەوتوو نەبوو: ' + String(err?.message || err) });
  });
});

app.get('/api/media/:id', (req: any, res: any) => {
  const entry = mediaStore.get(req.params.id);
  if (!entry) return res.status(404).end();
  res.type(entry.mime);
  res.sendFile(entry.input); // supports Range requests for seeking
});

app.delete('/api/media/:id', async (req: any, res: any) => {
  const entry = mediaStore.get(req.params.id);
  mediaStore.delete(req.params.id);
  if (entry) await rm(entry.dir, { recursive: true, force: true }).catch(() => {});
  res.json({ ok: true });
});

async function probeDuration(file: string): Promise<number> {
  try {
    const { stdout } = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], 120000);
    const d = parseFloat(stdout.trim());
    if (Number.isFinite(d) && d > 0) return d;
  } catch {}
  // ffprobe missing → parse ffmpeg's banner
  try {
    await runTool('ffmpeg', ['-hide_banner', '-i', file], 120000);
  } catch (e: any) {
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(e?.message || ''));
    if (m) return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
    if (e?.code === 'ENOENT') throw e;
  }
  return 0;
}

// Pick split points close to every `target` seconds, preferring the middle of a silence.
function planChunks(duration: number, silences: number[], target: number): { start: number; end: number }[] {
  if (duration <= target * 1.15) return [{ start: 0, end: duration }];
  const out: { start: number; end: number }[] = [];
  let start = 0;
  while (duration - start > target * 1.15) {
    const ideal = start + target;
    const window = silences.filter((t) => t > ideal - 45 && t < ideal + 20);
    const cut = window.length ? window.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a)) : ideal;
    out.push({ start, end: cut });
    start = cut;
  }
  out.push({ start, end: duration });
  return out;
}

app.post('/api/prepare', async (req: any, res: any) => {
  try {
    const { fileId, chunkSec = 300, enhanceAudio = false } = req.body || {};
    const entry = mediaStore.get(fileId);
    if (!entry) return res.status(404).json({ error: 'فایلەکە نەدۆزرایەوە. دووبارە زیادی بکەرەوە.' });
    if (entry.chunks.length) return res.json({ duration: entry.duration, chunks: entry.chunks.map(({ index, start, end }) => ({ index, start, end })) });

    // 1) one small mono audio track (works the same for video and audio files)
    const audio = path.join(entry.dir, 'audio.m4a');
    const filters = enhanceAudio ? ['-af', 'highpass=f=80,lowpass=f=8000,dynaudnorm=f=250:g=15'] : [];
    await runTool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', entry.input, '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', ...filters, '-c:a', 'aac', '-b:a', '64k', audio]);

    // 2) duration + silences
    const duration = await probeDuration(audio);
    let silences: number[] = [];
    const target = Math.min(600, Math.max(60, Number(chunkSec) || 300));
    if (duration > target * 1.15) {
      try {
        await runTool('ffmpeg', ['-nostdin', '-hide_banner', '-i', audio, '-af', 'silencedetect=noise=-32dB:d=0.35', '-f', 'null', '-']).then(({ stderr }) => {
          const starts = [...stderr.matchAll(/silence_start:\s*([\d.]+)/g)].map((m) => parseFloat(m[1]));
          const ends = [...stderr.matchAll(/silence_end:\s*([\d.]+)/g)].map((m) => parseFloat(m[1]));
          silences = starts.map((s0, i) => (ends[i] ? (s0 + ends[i]) / 2 : s0));
        });
      } catch (e) { logLine('silencedetect failed', String(e)); }
    }

    // 3) cut chunks (each well under Gemini's 20 MB inline limit: 10 min ≈ 4.8 MB)
    const plan = planChunks(duration || target, silences, target);
    const chunks: MediaEntry['chunks'] = [];
    for (let i = 0; i < plan.length; i++) {
      const file = path.join(entry.dir, `chunk_${i}.m4a`);
      if (plan.length === 1) {
        chunks.push({ index: 0, start: 0, end: plan[0].end, file: audio });
        break;
      }
      await runTool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', plan[i].start.toFixed(3), '-t', (plan[i].end - plan[i].start).toFixed(3), '-i', audio, '-c:a', 'aac', '-b:a', '64k', file]);
      chunks.push({ index: i, start: plan[i].start, end: plan[i].end, file });
    }
    entry.duration = duration;
    entry.chunks = chunks;
    logLine('prepare ok', entry.name, { duration, chunks: chunks.length });
    res.json({ duration, chunks: chunks.map(({ index, start, end }) => ({ index, start, end })) });
  } catch (error: any) {
    logLine('prepare failed', String(error?.stack || error));
    const { status, message } = describeError(error);
    res.status(status).json({ error: message });
  }
});

async function extractAudioFromVideo(base64Video: string): Promise<string> {
  const tempFolder = await mkdtemp(path.join(os.tmpdir(), 'dengbej-video-'));
  const inputPath = path.join(tempFolder, 'video-input');
  const outputPath = path.join(tempFolder, 'audio-output.m4a');

  try {
    await writeFile(inputPath, Buffer.from(base64Video, 'base64'));
    await runTool(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        inputPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '24000',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        outputPath,
      ]
    );
    return (await readFile(outputPath)).toString('base64');
  } finally {
    await rm(tempFolder, { recursive: true, force: true }).catch(() => {});
  }
}

export function normalizeAudioMimeType(rawMime?: string): string {
  if (!rawMime || typeof rawMime !== 'string') return 'audio/webm';
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav') return 'audio/wav';
  return base || 'audio/webm';
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error('MODEL_TIMEOUT'), { status: 503 }));
    }, timeoutMs);

    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// v1.1.1: backup models used only when the primary model is busy, over quota or unavailable
const BACKUP_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash'];

async function generateWithFallback(
  ai: GoogleGenAI,
  preferredModel: string,
  requestParams: {
    config?: Record<string, unknown>;
    contents: unknown;
  },
  mode: 'audio' | 'text' = 'audio',
  timeoutMs = 180000
): Promise<{ text: string; usedModel: string }> {
  void mode;
  const primaryCooling = (modelCooldownUntil.get(preferredModel) ?? 0) > Date.now();
  // Primary model twice (unless cooling down), then the backups, then the primary as a last resort
  const attempts = [
    ...(primaryCooling ? [] : [preferredModel, preferredModel]),
    ...BACKUP_MODELS.filter((m) => m !== preferredModel),
    ...(primaryCooling ? [preferredModel] : []),
  ];

  let lastError: any = null;
  let primaryError: any = null;
  for (let attemptIndex = 0; attemptIndex < attempts.length; attemptIndex++) {
    const candidateModel = attempts[attemptIndex];
    const isPrimary = candidateModel === preferredModel;
    if (attemptIndex === 1 && isPrimary) await new Promise((r) => setTimeout(r, 5000));
    const config = { ...(requestParams.config || {}) };
    // thinkingConfig.thinkingLevel is only understood by Gemini 3 models
    if (!/gemini-3/.test(candidateModel)) delete (config as any).thinkingConfig;
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: candidateModel,
          contents: requestParams.contents as any,
          config,
        }),
        timeoutMs
      );
      const text = typeof response.text === 'string' ? response.text.trim() : '';
      if (!isPrimary) logLine('used backup model', candidateModel);
      modelCooldownUntil.delete(candidateModel);
      return { text, usedModel: candidateModel };
    } catch (err: any) {
      lastError = err;
      if (isPrimary && !primaryError) primaryError = err;
      const status = Number(err?.status);
      logLine('gemini error', candidateModel, status || '', String(err?.message || err).slice(0, 600));
      // A bad API key will fail on every model: stop immediately
      if (status === 401 || (status === 400 && /api key/i.test(String(err?.message)))) throw err;
      if (isPrimary && (status === 429 || status === 503 || status === 500 || err?.message === 'MODEL_TIMEOUT')) {
        modelCooldownUntil.set(candidateModel, Date.now() + 2 * 60 * 1000);
      }
      if (isPrimary && status && ![429, 500, 503].includes(status)) {
        if (status !== 404 && status !== 403) throw err;
      }
      continue;
    }
  }

  throw primaryError || lastError || new Error('Gemini request failed');
}

/**
 * Audio Transcription Endpoint
 * Uses Gemini Flash audio understanding for Sorani transcription.
 */
app.post('/api/transcribe', async (req: any, res: any) => {
  try {
    const {
      audioData,
      mimeType,
      model = 'gemini-3.8-flash',
      thinkingLevel = 'MEDIUM',
      dialect = 'sorani',
      includeTimestamps = false,
      enableDiarization = false,
      customGlossary = '',
      fileId,
      chunkIndex,
    } = req.body || {};

    let serverChunkB64 = '';
    let chunkSeconds = 120;
    if (fileId) {
      const entry = mediaStore.get(fileId);
      const chunk = entry?.chunks.find((c) => c.index === Number(chunkIndex));
      if (!chunk) return res.status(404).json({ error: 'بەشی دەنگەکە نەدۆزرایەوە. فایلەکە دووبارە زیاد بکەرەوە.' });
      serverChunkB64 = (await readFile(chunk.file)).toString('base64');
      chunkSeconds = chunk.end - chunk.start;
    }

    if (!serverChunkB64 && (typeof audioData !== 'string' || !audioData.trim())) {
      return res.status(400).json({ error: 'داتای دەنگ نەدۆزرایەوە (Audio data is required)' });
    }

    if (model !== 'gemini-3.8-flash') {
      return res.status(400).json({
        error: 'تەنها Gemini 3.8 Flash بۆ شیکردنەوەی دەنگ بەردەستە.',
      });
    }

    if (thinkingLevel !== 'LOW' && thinkingLevel !== 'MEDIUM') {
      return res.status(400).json({ error: 'ڕێکخستنی LOW یان MEDIUM هەڵبژێرە.' });
    }

    const ai = getGeminiClient();

    // Clean base64 string if data URL prefix exists
    let base64Data = serverChunkB64
      ? serverChunkB64
      : audioData.includes('base64,')
      ? audioData.split('base64,')[1]
      : audioData;

    let targetMime = serverChunkB64 ? 'audio/mp4' : normalizeAudioMimeType(mimeType);
    if (targetMime.startsWith('video/')) {
      base64Data = await extractAudioFromVideo(base64Data);
      targetMime = 'audio/mp4';
    }

    let promptInstruction = `You are an elite native Sorani Kurdish (کوردیی سۆرانی - ناوەندی) speech-to-text linguist and transcriber.
Your task is to transcribe the spoken Kurdish audio with 100% lexical, grammatical, and orthographic accuracy into standard Kurdish Arabic-based script (ئەلفوبێی کوردی: ئ، ا، ب، پ، ت، ج، چ، ح، خ، د، ر، ڕ، ز، ژ، س، ش، ع، غ، ف، ڤ، ق، ک، گ، ل، ڵ، م، ن، و، وو، ۆ، هـ، ە، ی، ێ).

Strict Linguistic & Orthography Rules:
1. Listen carefully to the entire sentence context before deciding on ambiguous or fast-spoken words. Ensure every word makes grammatical and semantic sense in natural Sorani Kurdish.
2. Strictly enforce standard Kurdish Unicode characters:
   - Distinguish vowel 'ە' (U+06D5, e.g., دەکات، بەرنامە، گەورە) from consonant 'هـ' (U+0647, e.g., هەموو، هێز، شارەزا).
   - Distinguish trilled 'ڕ' (e.g., ڕاست، گەڕان) from tapped 'ر' (e.g., کران، سەر).
   - Distinguish velarized 'ڵ' (e.g., ساڵ، گوڵ، هەڵبژاردن) from plain 'ل' (e.g., لاو، سڵاو).
   - Distinguish 'ێ' (e.g., کێ، لێرە، دەنگبێژ) from 'ی' (e.g., کوردی، چی) and 'ۆ' (e.g., تۆ، بۆ، زۆر) from 'و' / 'وو'.
   - Always use Kurdish 'ک' (U+06A9) and 'گ' (U+06AF), never Arabic 'ك' or 'ي'.
3. Write compound words, prefixes/suffixes (ئەنجامی دەدات، بەشداری کردووە، لەگەڵماندا), and conversational contractions accurately according to what is actually spoken.
4. Add natural punctuation (کۆما ، خاڵ . نیشانەی پرسیار ؟).
5. Do NOT hallucinate or invent words if the audio is silent or contains only tone/noise. Output ONLY the exact transcribed Kurdish text without any introductory or concluding remarks.
6. Transcribe the WHOLE recording from the first to the last second; never stop early, never summarise or skip repeated parts. Timestamps are relative to the start of this audio clip.`;

    if (typeof customGlossary === 'string' && customGlossary.trim()) {
      promptInstruction += `\n7. Custom Kurdish Glossary & Proper Nouns: Pay special attention to these terms, names, or places and spell them exactly as written when heard in the audio: (${customGlossary.trim()}).`;
    }

    if (enableDiarization && includeTimestamps) {
      promptInstruction += `\n8. Speaker Diarization & Timestamps: Identify distinct speakers and format each segment on a new line with both timestamp range and speaker label, for example:
[00:00 - 00:05] قسەکەری ١: دەقی قسەکردن...
[00:05 - 00:12] قسەکەری ٢: وەڵامی قسەکەری دووەم...`;
    } else if (enableDiarization) {
      promptInstruction += `\n8. Speaker Diarization: Identify distinct speakers in the audio and prefix each speaker turn on a new line using Kurdish labels like:
قسەکەری ١: دەقی قسەکردن...
قسەکەری ٢: دەقی قسەکردن...`;
    } else if (includeTimestamps) {
      promptInstruction += `\n8. Format the transcription with sequential time tags on separate lines where natural pauses occur, for example:
[00:00 - 00:05] دەقی قسەکردن...
[00:05 - 00:12] بەشی دووەمی قسەکان...`;
    }

    const { text, usedModel } = await generateWithFallback(
      ai,
      model,
      {
        config: {
          maxOutputTokens: 32768,
          thinkingConfig: {
            thinkingLevel: thinkingLevel === 'LOW' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
          },
        },
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: targetMime,
                  data: base64Data,
                },
              },
              {
                text: promptInstruction,
              },
            ],
          },
        ],
      },
      'audio',
      Math.min(600000, Math.max(90000, (90 + chunkSeconds) * 1000))
    );

    return res.status(200).json({
      success: true,
      text: typeof text === 'string' ? text : '',
      model: usedModel,
      thinkingLevel,
      dialect,
    });
  } catch (error: any) {
    logLine('transcribe failed', String(error?.stack || error).slice(0, 1500));
    const { status, message } = describeError(error);
    return res.status(status).json({ error: message });
  }
});

/**
 * Intelligent Kurdish Text Analysis Endpoint
 * Uses Gemini Flash to polish, summarize, translate, or extract points
 */
app.post('/api/analyze', async (req: any, res: any) => {
  try {
    const { text, action } = req.body || {};

    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'دەق پێویستە بۆ شیکردنەوە (Text is required)' });
    }

    const ai = getGeminiClient();

    const systemInstruction = 'You are an expert Kurdish linguist and editor.';
    let userPrompt = '';

    switch (action) {
      case 'summarize':
        userPrompt = `کورتکراوەیەکی تێروتەسەل و پوخت بە زمانی کوردیی سۆرانی بۆ ئەم دەقەی خوارەوە بنووسە بە شێوەی ٣ بۆ ٥ خاڵی گرنگ:\n\n${text}`;
        break;
      case 'punctuate':
        userPrompt = `ئەم دەقە کوردییەی خوارەوە لە ڕووی ڕێنووس، پیتە تایبەتەکانی کوردی (ڕ، ڵ، ڤ، ۆ، ێ، ە)، خاڵبەندی (، . ؟ !) و دوورکەوتنەوە لە هەڵەی تایپ ڕێکبخە و چاکی بکە بەبێ گۆڕینی واتا. تەنها دەقە چاککراوەکە بنووسە بەبێ هیچ پێشەکییەک:\n\n${text}`;
        break;
      case 'translate_en':
        userPrompt = `Translate the following Kurdish (Sorani) text into natural, professional English. Output ONLY the English translation without preamble:\n\n${text}`;
        break;
      case 'extract_action_items':
        userPrompt = `لە ناو ئەم دەقە کوردییەدا، هەر بڕیارێک، داواکارییەک، یاخود کاری جێبەجێکردن (Action items) کە باسکراون بە خاڵبەندی بە کوردی دەربهێنە:\n\n${text}`;
        break;
      default:
        userPrompt = `ئەم دەقە بخوێنەرەوە و هەڵەچنی ڕێنووسی بکە:\n\n${text}`;
    }

    const { text: result } = await generateWithFallback(
      ai,
      'gemini-3.8-flash',
      {
        contents: userPrompt,
        config: {
          temperature: 0.2,
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      },
      'text'
    );

    return res.status(200).json({
      success: true,
      result: typeof result === 'string' ? result : '',
      action,
    });
  } catch (error: any) {
    logLine('analyze failed', String(error?.stack || error).slice(0, 1500));
    const { status, message } = describeError(error);
    return res.status(status).json({ error: message });
  }
});

app.get('/api/log', async (_req: any, res: any) => {
  try {
    const text = await readFile(LOG_FILE, 'utf8');
    res.type('text/plain').send(text.split('\n').slice(-200).join('\n'));
  } catch {
    res.type('text/plain').send('');
  }
});

// Setup Vite middleware in dev or static files in production
export async function startServer(requestedPort = port): Promise<number> {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const appRoot = process.env.DENGBEJ_APP_ROOT || process.cwd();
    const distPath = path.resolve(appRoot, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: any, res: any) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  return await new Promise<number>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, '127.0.0.1', () => {
      const address = httpServer.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Local server address is unavailable.'));
        return;
      }
      resolve(address.port);
    });
  });
}

if (process.env.DENGBEJ_MANUAL_START !== 'true') {
  startServer().catch(() => {
    process.exit(1);
  });
}
