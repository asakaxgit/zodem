---
"@zodem/core": minor
"@zodem/cli": minor
---

Phase 4: opt-in Standard JSON Schema fallback for the protobuf walker ([#21](https://github.com/asakaxgit/zodem/issues/21)).

Enable with `walkRegistry({ jsonSchemaFallback: true })` or `jsonSchemaFallback: true` in `zodem.config.ts`. Unsupported vendors that expose `~standard.jsonSchema` now receive an error message explaining how to opt in. Zod, Valibot, and ArkType native adapters are unchanged when the fallback is off.

Documents numeric/temporal/bytes defaults, `$ref` message identity, lockfile determinism, best-effort protovalidate rule mapping, and `strict` mode for fidelity warnings.