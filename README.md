# Dengbêj (دەنگبێژ)

**Sorani Kurdish speech-to-text** — transcribe Kurdish (Sorani) audio and video into editable text and subtitles.

Sorani Kurdish is spoken by millions of people but has very few open, usable speech tools. Dengbêj is a small desktop app (Windows / Electron) and local web app that uses the Google Gemini API to transcribe Sorani speech, with a transcript editor, history, and AI helper tools.

Built by Bako Kamaran in Chamchamal, Kurdistan Region, for transcribing and subtitling school videos.

> 📖 Sorani instructions: [README-SORANI.md](README-SORANI.md)

## Features

- Upload audio or video (MP4, MOV, WebM, MKV, AVI); video audio is extracted with FFmpeg
- Long files are split into chunks automatically
- Record directly from the microphone
- Editable transcript with local history
- Falls back to other Gemini models when the main model is busy or rate-limited
- Your API key is kept in memory only — never written to disk or bundled in the code

## Run locally

**Requirements:** Node.js, FFmpeg on your PATH, and a Gemini API key from Google AI Studio.

```bash
npm install
# optional: put GEMINI_API_KEY=your_key in .env.local, or enter it in the app
npm run dev
```

Build the Windows installer:

```bash
npm run package:win
```

## Privacy

Audio and prompts are sent to the Google Gemini API for transcription. On Gemini's free tier, Google may use that data to improve its products. Transcript history stays on your own computer.

## Contributing

Issues and pull requests are welcome — especially Sorani test audio, spelling/name corrections, and accuracy improvements.

## License

[MIT](LICENSE) © 2026 Bako Kamaran
