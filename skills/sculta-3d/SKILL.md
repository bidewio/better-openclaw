---
name: sculta-3d
description: "Model 3D parts with the Sculta engine at {{SCULTA_URL}}: write a short pipe script and get watertight GLB, STL, STEP, 3MF, OBJ, PNG previews or SVG blueprints back."
metadata:
  openclaw:
    emoji: "🗿"
---

# Sculta 3D Skill

Sculta turns a short declarative script (Sculta-Pipe) into watertight solid
geometry in milliseconds, without a GPU. The stack runs its HTTP server.

## Learn the language first

```bash
curl -s {{SCULTA_URL}}/spec
```

returns the language reference (shapes, selectors, booleans, units). Read it
before writing scripts.

## Evaluate a script

```bash
curl -s {{SCULTA_URL}}/v1/eval -H "Content-Type: application/json" -d '{
  "code": "p = box(40, 20, 6) | cut(cyl(5, 10)) | bevel(vertical, 1.5)",
  "unit": "mm",
  "strict": true,
  "format": "json"
}'
```

- `format: "json"` (default) returns `ok`, `parts`, `warnings` and a diff: use
  it while iterating.
- `format` `"glb"`, `"stl"`, `"step"`, `"3mf"`, `"obj"`, `"png"` or `"svg"`
  returns the file itself; save it with `-o part.stl`. Headers
  `X-Sculta-Watertight` and `X-Sculta-NonManifold` report the mesh's health.
- `strict: true` rejects a result that isn't manifold instead of returning it.

## Work in small steps

1. Block out the main body, check `ok` and the bounding box.
2. Add cuts and features one at a time, checking after each.
3. Render a `png` to look at it, then export the format the user asked for.

## Notes

- Units default to metres; pass `"unit": "mm"` for parts.
- The server reads no files from disk. To transform an existing mesh, send it
  base64 in `assets` and `load()` it by key.
- Sculta is GPL-3.0; models you make with it are yours.
