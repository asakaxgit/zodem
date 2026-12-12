# Conventions

The rules this codebase follows and why, not just what to run. `pnpm lint` enforces most of
this (`biome.json`) — this document is for the reasoning Biome's error message doesn't have
room for, and for the handful of things it can't check at all.

## `interface` for object shapes, `type` for unions and aliases

**Convention:** use `interface` for plain object shapes (IR nodes, config bags,
tool descriptors, …). Reserve `type` for unions, intersections, tuples,
mapped/conditional types, and primitive or function aliases (`ScalarName`,
`IRType`, `VendorTool`, …).

`style.useConsistentTypeDefinitions` is **off** in `biome.json`: Biome only
supports "all `type`" or "all `interface`", not this mixed rule — humans and
review carry the split.

The old "always `type`" rule existed because `type Foo = { … }` picked up an
implicit index signature, so values typed as `Foo` satisfied
`Record<string, unknown>` parameters without a cast — while the same shape as
an `interface` did not. That forced awkward `type` aliases (see historical
discussion in git history). **Fix:** widen boundaries instead of forcing every
object through `Record<string, unknown>`:

- `Codec.encode()` takes/returns **`object`** (not `Record<string, unknown>`)
  so interface-typed Zod inferences work (`packages/codec/test/codec.test.ts`'s
  recursive `CategoryShape` fixture uses `interface` again).
- `Codec.decode()` / protobuf-es `Message` inputs stay **`unknown`**, not
  `Record<string, unknown>` — class instances still lack index signatures
  ([#10](https://github.com/asakaxgit/zodem/pull/10)).
- `asInit()` / `createFrom()` accept **`object`** (validated as a plain record
  inside before the protobuf-es crossing).

Internal dynamic builders may still use `Record<string, unknown>` locals; only
**public parameter/return types** stay interface-friendly.

## Prefer `satisfies` for literals and lookup tables

Use TypeScript's `satisfies` operator when a value should be **checked** against
a type but keep **narrow literal inference** on its properties:

```typescript
const WKT_IMPORT = {
  "google.protobuf.Timestamp": "google/protobuf/timestamp.proto",
  // …
} satisfies Partial<Record<WellKnownTypeName, string>>;
```

Compared to alternatives:

- `: Record<string, string>` on the binding **widens** every property to
  `string` — you lose typo-checking on values (keys are already checked on
  assignment).
- `as Record<string, string>` **asserts** past the checker (forbidden here:
  `noUnsafeTypeAssertion`).
- `as const` alone preserves literals but does not verify values against
  `ScalarName`, `WellKnownTypeName`, etc.

Use `satisfies` for config objects and static maps keyed by a **union** type
(`WKT_IMPORT`, …) where indexed access uses that same union. Fixed key lists
can use a `readonly (keyof SomeMeta)[]` annotation instead (`ZODEM_META_KEYS`)
when the list is consumed against runtime `string` keys. For maps indexed by arbitrary runtime `string`
s (e.g. `INT_WIDEN`, `STRING_FORMAT_RULE`), use an explicit
`Record<string, T>` annotation instead — the initializer is still checked,
and the binding keeps a string index signature.

Do not sprinkle `satisfies` where a plain annotation or inference is already
clear — only where it adds a real check without noise.

## Arrow functions over `function` declarations

`nursery.useConsistentFunctionStyle` (`style: "expression"`). `const foo =
(...) => {...}`, not `function foo(...) {...}`. Two things TypeScript itself
cares about here that Biome won't warn you about ahead of time:

- **Assertion functions** (`asserts x is T`) need either a function
  declaration or a variable with an explicit function-type annotation —
  TypeScript won't infer an assertion signature from a bare arrow function's
  body. See `packages/core/src/lock.ts`'s `validateLock` for the pattern:
  `export const validateLock: (lock: unknown) => asserts lock is LockFile = (lock) => {...}`.
- Generator functions, and functions that rely on their own `this` or
  `arguments`, can't become arrow functions at all. There are none of these
  among the project's plain module-level functions today; if you add one
  (e.g. a class method needing dynamic `this`), it's exempt from this rule
  by definition — methods aren't covered by it.

## No unsafe type assertions — fix the type at the boundary, don't cast past it

`nursery.noUnsafeTypeAssertion` bans `as X` other than `as const`. The
project's default move when a value's real type is wider than what a
function needs is to **widen the function's own signature to match reality**
(so every caller drops its cast), not to assert past the mismatch at each
call site. This is exactly what
[#10](https://github.com/asakaxgit/zodem/pull/10) did for `Codec.decode`
(`unknown` instead of an open record type, because a protobuf-es `Message`
instance has no index signature), and widening `encode`/`asInit` to `object`
instead of `Record<string, unknown>` so **interface** shapes need no casts —
the same pattern throughout:

- **`packages/core/src/walker.ts`**'s `defOf()`/`checkDefsOf()` replaced a
  `Record<string, any>` view of Zod's internals with a real discriminated
  union of Zod's own exported `z.core.$Zod*Def`/`$ZodCheck*Def` types, so
  `switch (def.type)` narrows natively everywhere downstream — no casts, no
  `any`.
- **`packages/codec/src/codec.ts`**'s `decode` inputs and compiled steps use
  `unknown` where the runtime value may be a Message class; **outputs/encode
  inputs** use `object`, not `Record<string, unknown>`.
- **`packages/core/src/meta-store.ts`**'s `readFieldMeta()` reads zodem-owned
  metadata from a `WeakMap` keyed by vendor schema object identity (`ZodemSchema.meta()`
  / `zodem.schema(vendor).meta()` attaches field/proto/llm overrides without cloning the vendor).
  Each key is
  checked, not asserted into `ZodemFieldMeta`. Message/bytes identity uses the
  same store (`getIdentityMeta()`), not Zod's `z.registry` / `z.globalRegistry`.
- **`packages/codec/src/protobuf.ts`**'s `asInit()`/`createFrom()` are the
  single place a codec's plain-object output is asserted into protobuf-es's
  generated `MessageInitShape<Desc>`, so no caller needs `as never`.

A small `isRecord(v): v is Record<string, unknown>` predicate — `typeof v ===
"object" && v !== null` — recurs in several packages (`codec.ts`,
`registry.ts`, `schema.ts`, `tools.ts`). It's **deliberately duplicated**
rather than pulled into a shared util: most of these packages only import
`@zodem/core`'s types (erased by `verbatimModuleSyntax`), and a three-line
predicate isn't worth adding a real runtime dependency edge between
packages to share.

For a value whose kind is a compile-time-only distinction (e.g. telling
`z.discriminatedUnion()` apart from a plain `z.union()`, both `type:
"union"`), write a named type predicate instead of an inline
`typeof`/`instanceof` check — see `isPeelable()`
(`packages/llm/src/structure.ts`) for the shape: a function ending in
`: x is T`, with a comment explaining what distinguishes `T` from its
siblings.

**When a cast genuinely can't be avoided** — the value's realness is
guaranteed by something outside the type system (a documented library
contract, a cross-toolchain invariant), not just inconvenient to express —
fold every caller through one named, single-purpose function and put exactly
one `// biome-ignore lint/nursery/noUnsafeTypeAssertion: <reason>` on it,
explaining *why no annotation or predicate can express this*. Where a cheap
runtime check can narrow the gap even a little, add it immediately before
the cast rather than jumping straight to the ignore — four of the six below
do this: a malformed value now fails loudly, right at the boundary, instead
of surfacing as a confusing crash somewhere downstream (or, worse, silently
producing wrong output). As of this writing there are five production sites (plus one deliberate test
harness), and that's the complete list — if you find yourself needing another,
look hard for a boundary fix first (most casts turn out to be one):

| Site | Validated before the cast | Why the cast itself is still needed |
|---|---|---|
| `packages/core/src/adapters/zod/boundary.ts` (`zodDefOf`) | `def.type` is checked to be a `string` (throws if not). | The remaining crossing into Zod's `_zod.def`, the sanctioned library-author API (zod.dev/library-authors) — narrowing which *specific* def shape it is isn't on the public `z.ZodType` surface. |
| `packages/core/src/adapters/zod/boundary.ts` (`zodCheckDefsOf`) | Same check, `cdef.check` is a `string`. | Same boundary, check side. |
| `packages/core/src/adapters/zod/boundary.ts` (`zodViewFromIdentity`) / `adapters/valibot/boundary.ts` (`valibotSchemaView`, `valibotViewFromIdentity`) / `adapters/arktype/boundary.ts` (`arktypeSchemaView`, `materializeArktypeJson`, `arktypeViewFromIdentity`) | Runtime vendor checks (`~standard.vendor`, schema shape) before crossing. | Vendor internals are not modeled on `StandardSchemaV1`; adapters re-materialize ArkType/Valibot structures at the boundary only. |
| `packages/codec/src/protobuf.ts:27` (`asInit`) | Every key in `value` is checked against the schema's real field and oneof-group names (`schema.field`, `schema.oneofs`), catching a naming-derivation mismatch between the codec and protobuf-es before it would otherwise be silently dropped by `create()`. | Each field's *value* still can't be checked without re-deriving protobuf-es's own per-field-type validation — `create()` does that part. |
| `packages/core/test/walker.test.ts:231` | Not applicable — the test's whole point is to construct deliberately invalid input. | Bypasses `z.record()`'s own compile-time key-type constraint on purpose, to prove the *walker* also rejects the same input at runtime. |
| `examples/fullstack/shared/src/codecs.ts:14` | Deliberately **not** validated — see below. | A JSON import's inferred type is already a structural guess, not a checked one. |

That last one is a real, considered exception, not an oversight: the
surrounding comment states the file prefers "availability over strictness"
for a lockfile read that never persists (it's a browser-side module-init
path), so calling `validateLock()` there would add a throw this file
deliberately doesn't want. If that tradeoff ever changes, `validateLock()` is
already there, importable, and does the full check described above.

(Self-referential `z.lazy()` fixtures still need an explicitly-typed
indirection — see `packages/codec/test/codec.test.ts`'s `categoryRef`
pattern — but `CategoryShape` itself is an `interface`; no cast is required
to pass values through `codec.encode()`.)

## `noNonNullAssertion` is off, on purpose

The codebase uses `!` pervasively where a guard a few lines above already
proves the value is present (`noUncheckedIndexedAccess` is on, so indexed
access is `T | undefined` even after an `in`/`.length`/`.has()` check that
doesn't itself narrow the indexed-access expression). Prefer `!` over a cast
in exactly that situation — it asserts precisely the one thing that isn't
proven (possible `undefined`), not a whole different type.

## Arrow *expressions*, not `function` expressions

`complexity.useArrowFunction` complements
`nursery.useConsistentFunctionStyle`: the nursery rule bans module-level
`function foo() {}` declarations in favor of `const foo = () => {}`; this one
bans the same shape when it appears as an expression (`(function () {})`,
callbacks written with the `function` keyword). Class methods and the rare
generator/assertion shapes called out above stay on `function` where
TypeScript requires it.

## `import type` / `export type`

`style.useImportType` and `style.useExportType` enforce type-only imports and
re-exports. This matches `verbatimModuleSyntax` in `tsconfig.base.json` — a
value import of something that erases at compile time is both a tsc error and a
lint error.

## No explicit `any`

`suspicious.noExplicitAny` rejects `any` in annotations. The one exception is
a test that deliberately constructs an un-typeable self-referential `z.lazy()`
to prove the walker fails loudly (`packages/core/test/walker.test.ts` — see
the `biome-ignore` there). Fix real `any` by widening/narrowing at the
boundary with a predicate or union, not by sprinkling `any` at call sites.

## Unused bindings

`correctness.noUnusedImports`, `correctness.noUnusedVariables`, and
`correctness.noUnusedFunctionParameters` keep dead code and drifted signatures
visible. Prefix intentionally unused parameters with `_` when an API shape
requires a name you don't read.

## Small style rules (high signal, low ceremony)

| Rule | What it catches |
|---|---|
| `style.noParameterAssign` | Reassigning parameters — use a `const` local instead. |
| `style.useConst` | `let` that is never reassigned. |
| `style.useReadonlyClassProperties` | Class fields that are only assigned in the constructor. |
| `style.useCollapsedElseIf` | `else { if (...) {` chains that should be `else if`. |
| `style.useDefaultSwitchClause` | Switches with no `default` — pair with `const _exhaustive: never = x` inside `default` so `nursery.useExhaustiveSwitchCases` still proves exhaustiveness at compile time (see `typeKey()` in `packages/core/src/lock.ts`). |
| `complexity.noForEach` | `.forEach()` — prefer `for...of` so control flow stays obvious. |

## `Array#sort` always gets a comparator

`suspicious.useArraySortCompare` (type-aware) rejects `.sort()` with no
compare function — the default UTF-16 string sort is almost never what you
want for numbers *or* for protobuf reserved names you plan to emit. Pass an
explicit comparator (`(a, b) => a - b`, `(a, b) => a.localeCompare(b)`, …).

## Type-aware rules need the `types` domain

`noFloatingPromises`, `noMisusedPromises`, `useAwaitThenable`,
`noMisleadingReturnType`, `noUselessTypeConversion`,
`suspicious.noUnnecessaryConditions`, and `suspicious.useArraySortCompare` all
require Biome's type-inference engine, turned on via `linter.domains.types` in
`biome.json`. This is set to `"recommended"` (same set `"all"` would turn on for
those two suspicious rules, but without pulling in every other `"all"` rule).
If you add another type-aware rule, confirm it actually fires (test it against a
deliberately-bad snippet) rather than assuming listing it under `rules` is
enough — without the domain enabled, these rules are silent no-ops.

When `noUnnecessaryConditions` disagrees with `noUncheckedIndexedAccess` — it
fires on defensive `?.` where the type checker already knows the receiver is
defined — prefer the non-null assertion `!` on that one access (see
`packages/llm/test/schema.test.ts`) rather than optional chaining that lies
about uncertainty or a cast that widens the type.

## Formatter and organize-imports assist stay off

`formatter.enabled` and `assist.enabled` are both `false` in `biome.json`.
Turning the formatter on would reformat the entire repo for whitespace/style
with no semantic benefit; this project lint-onlys. Organize-imports via assist
would create large noisy diffs across packages that already import consistently
by hand and are guarded by `useImportType` / `verbatimModuleSyntax` instead.

## Stricter TypeScript defaults

`tsconfig.base.json` (extended by package configs and `tsconfig.test.json`)
enables, on top of `strict` and `noUncheckedIndexedAccess`:

| Flag | Why |
|---|---|
| `noImplicitOverride` | Subclass methods that override must say `override`. |
| `noFallthroughCasesInSwitch` | `switch` cases must `break`/`return`/`throw` — pairs with `useDefaultSwitchClause`. |
| `noUnusedLocals` / `noUnusedParameters` | Mirrors the Biome unused-* rules at compile time. |

`exactOptionalPropertyTypes` is **not** enabled: most Zod/protobuf-shaped objects
in this codebase use optional keys with "missing" and "present but undefined" used
interchangeably at runtime; turning the flag on would force widespread
`| undefined` annotations and casts without catching real bugs today.

## Multi-vendor adapters (`@standard-schema/spec` work)

Upcoming phases add several schema vendors behind one zodem surface. Keep each
vendor's unsafe crossings **inside that vendor's adapter module** — one or a
few single-purpose boundary functions per direction (vendor → IR, IR → vendor
tooling), each documented like the six cast sites above. Callers in `core`,
`walker`, `codec`, and `cli` talk only in zodem's own types (`IR*`, registry
helpers, predicates). **Do not add new `as` / `biome-ignore` sites outside those
adapter boundaries** to make a refactor compile; widen/narrow the adapter's
public signature instead so every caller stays cast-free.

The opt-in JSON Schema fallback (`packages/core/src/adapters/json-schema/`) is
another adapter: it materializes `~standard.jsonSchema.output({ target })` into
`JsonSchemaView` identities and implements `SchemaIntrospector` without exposing
raw JSON Schema on public APIs. `walker.ts` may call `jsonSchemaViewFromIdentity`
and `isJsonSchemaBytesNode` for format safety, but all `$ref`/`$defs` resolution
stays inside the adapter tree.

## Branches, commits, and PRs

Use descriptive branch names (`chore/…`, `feat/…`, `fix/…`). Do **not** prefix
branches with `agent-` (reserved for automation experiments). Keep commits
small and focused — config/rules, mechanical fixes, and docs are separate
commits when that keeps review readable (see git history and
[CONTRIBUTING.md](CONTRIBUTING.md)).
