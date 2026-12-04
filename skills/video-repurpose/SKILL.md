---
name: video-repurpose
description: "Turn a long video into captioned vertical clips for Shorts, Reels and TikTok with Whisper and FFmpeg."
metadata:
  openclaw:
    emoji: "✂️"
---

# Video Repurposing: Long Form to Short Clips

Use Whisper to find the moments worth clipping and FFmpeg to cut, reframe and caption them.
Work in the shared media folder (`{{FFMPEG_SHARED_DIR}}`).

## 1. Transcript with timestamps

```bash
ffmpeg -y -i long.mp4 -vn -ac 1 -ar 16000 audio.wav
curl -s -X POST "http://{{WHISPER_HOST}}:{{WHISPER_PORT}}/v1/audio/transcriptions" \
  -F "file=@audio.wav" -F "model=base" -F "response_format=verbose_json" > transcript.json
```

## 2. Pick clips
Read `transcript.json` segments and choose 3–5 moments of 20–60 s that stand alone: a clear claim,
a story with a payoff, a surprising number, a strong opinion. Start on the hook sentence, not the warm-up.
Write them as `clips.txt` lines: `start end title`.

## 3. Cut and reframe to 9:16

```bash
ffmpeg -y -ss 00:12:03.5 -to 00:12:48 -i long.mp4 \
  -vf "crop=ih*9/16:ih,scale=1080:1920" -c:v libx264 -crf 20 -preset veryfast -c:a aac clip1.mp4
```

Centre crop suits a single speaker; for two speakers, crop around the active one per segment.

## 4. Burn in captions

```bash
curl -s -X POST "http://{{WHISPER_HOST}}:{{WHISPER_PORT}}/v1/audio/transcriptions" -F "file=@clip1.mp4" -F "model=base" -F "response_format=srt" > clip1.srt
ffmpeg -y -i clip1.mp4 -vf "subtitles=clip1.srt:force_style='Fontsize=14,Bold=1,Outline=2,Alignment=2,MarginV=60'" \
  -c:v libx264 -crf 20 -preset veryfast -c:a copy clip1-captioned.mp4
```

## Tips
- Most viewers watch muted: captions are not optional.
- Keep captions in the middle-lower third, clear of platform UI.
- Hand clips to a scheduling skill (Postiz, Mixpost) with a one-line hook per platform.
