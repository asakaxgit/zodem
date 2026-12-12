# Instructions for AI coding agents

Concise rules for automated or assisted work in **asakaxgit/zodem**. Humans follow
[CONTRIBUTING.md](CONTRIBUTING.md) too; this file is the agent-oriented summary.

## Architecture gate (new APIs and breaking changes)

Before writing implementation code, get architecture agreement on a **dedicated
GitHub issue** when the change would:

- Add or change a **public API** (exported types, functions, CLI behavior, package surface).
- Change **wire or lockfile format** (`.proto` output semantics, lockfile schema, compatibility guarantees).
- Introduce a **breaking change** for consumers of any `@zodem/*` package.

Do **not** invent or land unapproved public API or format changes inside an
implementation PR. If the task implies a new surface area, open or reference the
issue first and implement only what that issue describes.

## Coding conventions and tooling

Source of truth, in order:

1. **[CONVENTIONS.md](CONVENTIONS.md)** — *why* (boundaries, casts, `type` vs `interface`, adapter rules).
2. **[CONTRIBUTING.md](CONTRIBUTING.md)** — setup, scripts, PR habits.
3. **[biome.json](biome.json)** and **[tsconfig.base.json](tsconfig.base.json)** — enforced lint and TypeScript defaults.

Follow existing policy:

- **Fix types at boundaries**; do not add `as` casts or new `biome-ignore` suppressions to satisfy lint. Vendor and toolchain crossings belong in named, single-purpose boundary functions (see `CONVENTIONS.md`).
- **`interface` for object shapes, `type` for unions/aliases** — see `CONVENTIONS.md`; public APIs use `object`/`unknown` at boundaries, not `Record<string, unknown>`, so interfaces need no casts.
- Prefer **`satisfies`** on config literals and lookup tables to validate against a type without widening literals or using `as` (see `CONVENTIONS.md`).
- **`pnpm example:generate:check`** must stay green; if schemas change, regenerate and commit `.proto`/lockfile intentionally and call that out in the PR.

## Git, PR, and release discipline

- **Branch names:** descriptive prefixes only (`feat/…`, `fix/…`, `chore/…`, `docs/…`). Never `agent-…`.
- **Commits:** small, focused, **English** messages.
- **Before opening or updating a PR**, run the full local CI sequence (after `pnpm install` on a fresh clone, run `pnpm build` then `rm -rf examples/fullstack/shared/node_modules && pnpm install` so the `zodem` bin links under pnpm 11):

  ```bash
  pnpm build
  pnpm lint
  pnpm typecheck
  pnpm typecheck:tests
  pnpm test
  pnpm example:generate:check
  pnpm example:buf:lint
  ```

- **Do not** merge PRs, force-push to `main`, run `npm publish` / `pnpm changeset publish`, or ship version bumps unless the user explicitly instructs you.