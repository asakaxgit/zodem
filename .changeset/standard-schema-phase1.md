---
"@zodem/core": major
"@zodem/proto": major
"@zodem/codec": major
"@zodem/cli": major
"@zodem/llm": major
---

`@zodem/core` now targets [@standard-schema/spec](https://github.com/standard-schema/standard-schema) (`StandardSchemaV1`) instead of Zod-only registration:

- **`zodem.message(fullName, schema)`** accepts a Standard Schema (typically `z.object({...})`), not a raw Zod shape.
- **`zodem.meta(schema, patch)`** replaces Zod `.meta({ proto, field, name, validate, llm })` for zodem-owned metadata without cloning schemas.
- **Identity/metadata** live in zodem-owned `WeakMap`s (`getIdentityMeta`, `readFieldMeta`); **`zodemRegistry`** and `z.globalRegistry` reads are removed.
- **`validateWith` / `safeValidateWith` / `safeValidateWithSync`** and **`StandardValidationError`** provide vendor-neutral runtime validation.
- **`zod`** is an optional peer dependency of `@zodem/core`; the protobuf walker still requires Zod until Phase 3.

Update call sites to pass `z.object(...)` and use `zodem.meta()` for wire/LLM overrides.