---
"@zodem/core": minor
"@zodem/proto": minor
"@zodem/cli": minor
---

The protobuf walker in `@zodem/core` now introspects **Zod**, **Valibot**, and **ArkType** through internal vendor adapters (`SchemaIntrospector`) keyed off `vendor["~standard"].vendor`, instead of reading Zod `_zod.def` directly in `walker.ts`. Unsupported vendors fail with a clear error pointing to the Phase 4 JSON Schema fallback ([#21](https://github.com/asakaxgit/zodem/issues/21)).