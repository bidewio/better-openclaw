# Frozen

This package is frozen: it is excluded from the root `build`, `test`, `lint` and `typecheck` scripts and from CI while the project refocuses on the core stack generator.

Build it explicitly with `pnpm build:frozen`. Known issue (mission-control): `tsc -b` reports implicit-any errors until Convex codegen is re-run with `npx convex dev` against a real deployment.
