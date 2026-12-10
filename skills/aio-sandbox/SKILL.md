---
name: aio-sandbox
description: "Run shell commands, Python and a real browser in the AIO Sandbox at {{AIO_SANDBOX_URL}}. Browser downloads, shell and files share one filesystem."
metadata:
  openclaw:
    emoji: "🧰"
---

# AIO Sandbox Skill

AIO Sandbox is one container with a browser, shell, file API, Jupyter and VS
Code. Everything shares `/home/gem/workspace`, so a file the browser downloads
can be opened by the shell at once. Use it for untrusted code and for tasks
that mix browsing with running code; nothing runs on the agent's own host.

Every request needs the API key:

```bash
H="X-AIO-API-Key: $AIO_SANDBOX_API_KEY"
```

## Run a shell command

```bash
curl -s -X POST {{AIO_SANDBOX_URL}}/v1/shell/exec -H "$H" \
  -H "Content-Type: application/json" \
  -d '{"command": "ls -la /home/gem/workspace"}'
```

The response carries the shell's session id in `data.session_id`; send it back
as `"id"` to keep working in the same shell (same directory and environment).

## Run Python

```bash
curl -s -X POST {{AIO_SANDBOX_URL}}/v1/jupyter/execute -H "$H" \
  -H "Content-Type: application/json" \
  -d '{"code": "import sys; print(sys.version)"}'
```

## Read and write files

```bash
curl -s -X POST {{AIO_SANDBOX_URL}}/v1/file/write -H "$H" \
  -H "Content-Type: application/json" \
  -d '{"file": "/home/gem/workspace/notes.md", "content": "# Notes\n"}'
curl -s -X POST {{AIO_SANDBOX_URL}}/v1/file/read -H "$H" \
  -H "Content-Type: application/json" \
  -d '{"file": "/home/gem/workspace/notes.md"}'
```

## Use the browser

- Screenshot of the current page: `GET {{AIO_SANDBOX_URL}}/v1/browser/screenshot`
- Chrome DevTools Protocol for Playwright or Puppeteer: `GET {{AIO_SANDBOX_URL}}/cdp/json/version`
  gives the WebSocket URL to connect to.

## MCP

The sandbox serves MCP over HTTP at `{{AIO_SANDBOX_URL}}/mcp` (browser, file,
shell and markitdown tools). Send the same API key header.

## For people

VNC of the sandbox desktop: `/vnc/index.html?autoconnect=true`. VS Code:
`/code-server/`. API reference: `/v1/docs`. Add `?api_key=` with the key when
opening these in a browser.

## Notes

- The sandbox runs with Docker's seccomp filter turned off so Chromium can use
  its own sandbox. Treat it as the place for untrusted code, not as a place to
  keep secrets.
- Long commands: pass `"async_mode": true`, then poll with `/v1/shell/wait` or
  `/v1/shell/view` and the session id rather than holding the request open.
