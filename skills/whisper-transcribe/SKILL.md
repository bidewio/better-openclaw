---
name: whisper-transcribe
description: "Transcribe or subtitle audio and video with the stack's Faster Whisper server (OpenAI-compatible API)."
metadata:
  openclaw:
    emoji: "🎙️"
---

# Whisper Transcription

Faster Whisper serves an OpenAI-compatible API at `http://{{WHISPER_HOST}}:{{WHISPER_PORT}}`.

## Transcribe

```bash
curl -s -X POST "http://{{WHISPER_HOST}}:{{WHISPER_PORT}}/v1/audio/transcriptions" \
  -F "file=@recording.mp3" -F "model=base" -F "language=en"
```

## Subtitles

```bash
curl -s -X POST "http://{{WHISPER_HOST}}:{{WHISPER_PORT}}/v1/audio/transcriptions" \
  -F "file=@talk.mp3" -F "model=base" -F "response_format=srt" > talk.srt
```

`response_format` also accepts `vtt`, `text`, `json` and `verbose_json` (with segment timestamps).

## Models

```bash
curl -s "http://{{WHISPER_HOST}}:{{WHISPER_PORT}}/v1/models"
```

## Tips
- Extract audio from video first: `ffmpeg -i input.mp4 -vn -ac 1 -ar 16000 audio.wav`.
- Larger models are more accurate and slower; this image runs on CPU by default.
