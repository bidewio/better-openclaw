---
name: fonoster-voice
description: "Build programmable voice applications (calls, IVR, speech) on the stack's Fonoster server."
metadata:
  openclaw:
    emoji: "📞"
---

# Fonoster: Programmable Voice

Fonoster is an open-source alternative to Twilio. In this stack its API listens on
`fonoster:50051` (gRPC) with an HTTP endpoint on `fonoster:8080`.

## Use the SDK

```bash
npm install @fonoster/sdk
```

```js
const SDK = require("@fonoster/sdk");
const client = new SDK.Client({
  endpoint: "fonoster:50051",
  accessKeyId: process.env.FONOSTER_WORKSPACE_ID, // the workspace's access key ID
  allowInsecure: true, // plain gRPC inside the stack network
});
await client.loginWithApiKey(process.env.FONOSTER_API_KEY, process.env.FONOSTER_API_SECRET);

const calls = new SDK.Calls(client);
await calls.createCall({ from: "+15551230000", to: "+15559870000", appRef: "<application-ref>" });
```

Voice applications (what happens on a call) are written with `@fonoster/voice`
(`say`, `gather`, `dial`, `record`) and registered as an Application with a TTS and STT vendor.

## Tips
- Calls need a SIP trunk and a number configured in the Fonoster workspace first.
- Placing calls costs money with most trunk providers; confirm numbers before dialing.
- Check the Fonoster docs (fonoster.com/docs) for the version you run; the SDK API changed between major versions.
