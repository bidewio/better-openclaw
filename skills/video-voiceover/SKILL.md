---
name: video-voiceover
description: "Add a narrated voiceover and background music to a video with a text-to-speech API and FFmpeg."
metadata:
  openclaw:
    emoji: "🗣️"
---

# Video Voiceover

Generate narration with any OpenAI-compatible text-to-speech endpoint (OpenAI, LocalAI, LiteLLM,
ElevenLabs via a proxy) and mix it into a video with FFmpeg.

## 1. Script
Write for the ear: short sentences, one idea each, about 150 words per minute. Mark each scene
with the timestamp it should start at.

## 2. Synthesize

```bash
curl -s "$TTS_BASE_URL/v1/audio/speech" -H "Authorization: Bearer $TTS_API_KEY" -H "Content-Type: application/json" \
  -d '{"model": "'"$TTS_MODEL"'", "voice": "'"$TTS_VOICE"'", "input": "Welcome to the demo."}' > scene1.mp3
```

## 3. Mix

```bash
# Place scene1.mp3 at 2.0 s, duck music to 15%, keep the original video
ffmpeg -y -i video.mp4 -i scene1.mp3 -i music.mp3 -filter_complex \
  "[1:a]adelay=2000|2000[vo];[2:a]volume=0.15[bg];[vo][bg]amix=inputs=2:duration=longest[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -shortest out.mp4
```

## Tips
- Check the voice's licence terms before commercial use.
- Disclose synthetic voices where platforms or local law require it.
