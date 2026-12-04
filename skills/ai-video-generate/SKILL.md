---
name: ai-video-generate
description: "Plan, prompt and generate AI video clips (Veo, Kling, Seedance, Runway, Wan) and assemble them into edits."
metadata:
  openclaw:
    emoji: "🎞️"
---

# AI Video Generation

Use hosted video models for shots you cannot film: B-roll, product hero shots, abstract
visuals. Assemble and caption the results with FFmpeg or a programmatic editor
(Remotion, HyperFrames).

## Choosing a model (check current docs; this field changes monthly)
- **Google Veo 3.x**: strong realism and native audio; via Gemini API / Vertex AI.
- **Kling 3.x**: strong motion control and image-to-video.
- **ByteDance Seedance 2.x**: multi-reference input (images, clips, audio).
- **Runway Gen-4.5**: editing-oriented, references and consistency tools.
- **Wan 2.x**: open weights; self-host on a GPU or use an aggregator.
- **Aggregators** (fal.ai, Replicate): one API key, swap models without rewriting code.
- OpenAI's Sora 2 API was shut down in September 2026; migrate any old pipelines.

## Prompt structure
`[shot type and lens] of [subject] [action], [setting], [lighting], [camera movement], [style], [duration]`

Example: "Close-up, 50 mm, of a barista pouring latte art in slow motion, warm morning light
through a café window, slow push-in, photorealistic, 6 seconds."

## Workflow
1. Write a shot list (one line per shot, 4–8 s each) from the script.
2. Generate a still first (image model) and use image-to-video for consistent characters and products.
3. Generate 2–3 takes per shot; pick the best, regenerate only failures.
4. Assemble, add voiceover, music and captions; export 9:16, 1:1 and 16:9 as needed.

## Rules
- Never generate real people's likeness, logos or trademarks without permission.
- Label AI-generated footage where platforms require it.
- Track cost per shot; video models bill per second of output.
