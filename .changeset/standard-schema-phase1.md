---
"@zodem/core": major
"@zodem/proto": major
"@zodem/codec": major
"@zodem/cli": major
"@zodem/llm": major
---

`@zodem/core` now targets [@standard-schema/spec](https://github.com/standard-schema/standard-schema) via a thin **`ZodemSchema`** wrapper instead of Zod-only registration:

- **`zodem.schema(vendor)`** wraps any Standard Schema vendor; **`ZodemSchema.meta(patch)`** replaces Zod `.meta({ proto, field, name, validate, llm })` and top-level `zodem.meta()` for zodem-owned metadata without cloning the vendor.
- **`zodem.message(fullName, schema)`** / **`zodem.bytes()`** accept and return `ZodemSchema`; use **`.vendor`** for vendor-specific APIs.
- **Identity/metadata** live in zodem-owned `WeakMap`s (`getIdentityMeta`, `readFieldMeta`); **`zodemRegistry`** and `z.globalRegistry` reads are removed.
- **`validateWith` / `safeValidateWith` / `safeValidateWithSync`** and **`StandardValidationError`** validate through the wrapper (delegating to the vendor's `~standard.validate`).
- **`zod`** is an optional peer dependency of `@zodem/core`; the protobuf walker still requires Zod until Phase 3.

Update call sites to `zodem.schema(z.object({...}))` (or other vendors) and `.meta()` on the wrapper for wire/LLM overrides.

`@zodem/llm` (Phase 2): `toJsonSchema` / tool helpers accept **`ZodemSchema` only** and emit JSON Schema via **`~standard.jsonSchema.output`** (no `zod` peer dependency). Valibot requires `toStandardJsonSchema()` from `@valibot/to-json-schema`. Legacy `toJsonSchema` target `"draft-04"` maps to `"draft-07"`.