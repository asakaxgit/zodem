# @zodem/cli

## 1.0.0

### Major Changes

- e13ae85: `@zodem/core` now targets [@standard-schema/spec](https://github.com/standard-schema/standard-schema) via a thin **`ZodemSchema`** wrapper instead of Zod-only registration:
  
  - **`zodem.schema(vendor)`** wraps any Standard Schema vendor; **`ZodemSchema.meta(patch)`** replaces Zod `.meta({ proto, field, name, validate, llm })` and top-level `zodem.meta()` for zodem-owned metadata without cloning the vendor.
  - **`zodem.message(fullName, schema)`** / **`zodem.bytes()`** accept and return `ZodemSchema`; use **`.vendor`** for vendor-specific APIs.
  - **Identity/metadata** live in zodem-owned `WeakMap`s (`getIdentityMeta`, `readFieldMeta`); **`zodemRegistry`** and `z.globalRegistry` reads are removed.
  - **`validateWith` / `safeValidateWith` / `safeValidateWithSync`** and **`StandardValidationError`** validate through the wrapper (delegating to the vendor's `~standard.validate`).
  - **`zod`** is an optional peer dependency of `@zodem/core`; the protobuf walker still requires Zod until Phase 3.
  
  Update call sites to `zodem.schema(z.object({...}))` (or other vendors) and `.meta()` on the wrapper for wire/LLM overrides.
  
  `@zodem/llm` (Phase 2): `toJsonSchema` / tool helpers accept **`ZodemSchema` only** and emit JSON Schema via **`~standard.jsonSchema.output`** (no `zod` peer dependency). Valibot requires `toStandardJsonSchema()` from `@valibot/to-json-schema`. Legacy `toJsonSchema` target `"draft-04"` maps to `"draft-07"`.

### Minor Changes

- 9812046: The protobuf walker in `@zodem/core` now introspects **Zod**, **Valibot**, and **ArkType** through internal vendor adapters (`SchemaIntrospector`) keyed off `vendor["~standard"].vendor`, instead of reading Zod `_zod.def` directly in `walker.ts`. Unsupported vendors fail with a clear error pointing to the Phase 4 JSON Schema fallback ([#21](https://github.com/asakaxgit/zodem/issues/21)).
- ed34260: Phase 4: opt-in Standard JSON Schema fallback for the protobuf walker ([#21](https://github.com/asakaxgit/zodem/issues/21)).
  
  Enable with `walkRegistry({ jsonSchemaFallback: true })` or `jsonSchemaFallback: true` in `zodem.config.ts`. Unsupported vendors that expose `~standard.jsonSchema` now receive an error message explaining how to opt in. Zod, Valibot, and ArkType native adapters are unchanged when the fallback is off.
  
  Documents numeric/temporal/bytes defaults, `$ref` message identity, lockfile determinism, best-effort protovalidate rule mapping, and `strict` mode for fidelity warnings.

### Patch Changes

- Updated dependencies [e13ae85]
- Updated dependencies [9812046]
- Updated dependencies [ed34260]
  - @zodem/core@1.0.0
  - @zodem/proto@1.0.0

## 0.1.1

### Patch Changes

- 4ff336b: End-to-end verification of trusted publishing
- Updated dependencies [4ff336b]
  - @zodem/core@0.1.1
  - @zodem/proto@0.1.1
