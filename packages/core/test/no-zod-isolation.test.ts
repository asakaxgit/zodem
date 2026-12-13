import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testFile = fileURLToPath(import.meta.url);
const coreRoot = join(dirname(testFile), "..");
const packagesRoot = join(coreRoot, "..");

const packageRoots = {
  core: coreRoot,
  codec: join(packagesRoot, "codec"),
  proto: join(packagesRoot, "proto"),
  llm: join(packagesRoot, "llm"),
} as const;

const collectDistSources = (distDir: string, ext: ".js" | ".d.ts"): string[] => {
  if (!existsSync(distDir)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(ext)) out.push(path);
    }
  };
  walk(distDir);
  return out;
};

const zodImport = /from\s+["']zod["']/u;

describe("@zodem/* built output", () => {
  it("does not emit runtime or declaration imports from zod", () => {
    for (const [name, root] of Object.entries(packageRoots)) {
      const distDir = join(root, "dist");
      if (!existsSync(distDir)) {
        throw new Error(`run pnpm build before this test (missing dist for ${name})`);
      }
      for (const file of [...collectDistSources(distDir, ".js"), ...collectDistSources(distDir, ".d.ts")]) {
        const source = readFileSync(file, "utf8");
        expect(source, `${name}: ${file}`).not.toMatch(zodImport);
      }
    }
  });
});

describe("@zodem packages without zod installed", () => {
  const installAndRun = (script: string): string => {
    const workDir = mkdtempSync(join(tmpdir(), "zodem-no-zod-"));
    try {
      writeFileSync(
        join(workDir, "package.json"),
        JSON.stringify(
          {
            name: "zodem-no-zod-isolation",
            private: true,
            type: "module",
            dependencies: {
              "@standard-schema/spec": "1.1.0",
              "@zodem/core": `file:${packageRoots.core}`,
              "@zodem/codec": `file:${packageRoots.codec}`,
              "@zodem/proto": `file:${packageRoots.proto}`,
              "@zodem/llm": `file:${packageRoots.llm}`,
            },
          },
          null,
          2,
        ),
      );

      execSync("npm install --ignore-scripts", { cwd: workDir, stdio: "pipe" });

      writeFileSync(join(workDir, "run.mjs"), script);

      return execFileSync(process.execPath, [join(workDir, "run.mjs")], {
        cwd: workDir,
        encoding: "utf8",
        env: { ...process.env, NODE_PATH: undefined },
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  };

  it("loads dist and runs core schema, message, bytes, and validateWith", () => {
    if (!existsSync(join(packageRoots.core, "dist", "index.js"))) {
      throw new Error("run pnpm build in packages/core before this test");
    }

    const output = installAndRun(`import { zodem, validateWith, safeValidateWith } from "@zodem/core";

const objectVendor = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value) {
      if (value && typeof value === "object" && "id" in value) {
        return { value };
      }
      return { issues: [{ message: "bad", path: [] }] };
    },
  },
};

const wrapped = zodem.schema(objectVendor).meta({ field: 1 });
const Msg = zodem.message("acme.t.v1.Payload", wrapped);
const b = zodem.bytes();
await validateWith(b, new Uint8Array([1, 2]));
await validateWith(Msg, { id: "x" });
const bad = await safeValidateWith(Msg, null);
if (bad.success) throw new Error("expected validation failure");
import { createCodecs } from "@zodem/codec";
import { emitProto } from "@zodem/proto";
import { toJsonSchema } from "@zodem/llm";

if (typeof createCodecs !== "function") throw new Error("codec export");
if (typeof emitProto !== "function") throw new Error("proto export");
if (typeof toJsonSchema !== "function") throw new Error("llm export");
console.log("ok", Msg.vendor["~standard"].vendor, typeof zodem.schema);
`);

    expect(output.trim()).toBe("ok test function");
  });

  it("typechecks a consumer that imports all @zodem packages (skipLibCheck: false)", () => {
    const workDir = mkdtempSync(join(tmpdir(), "zodem-no-zod-tsc-"));
    try {
      writeFileSync(
        join(workDir, "package.json"),
        JSON.stringify(
          {
            name: "zodem-no-zod-tsc",
            private: true,
            type: "module",
            dependencies: {
              "@standard-schema/spec": "1.1.0",
              "@zodem/core": `file:${packageRoots.core}`,
              "@zodem/codec": `file:${packageRoots.codec}`,
              "@zodem/proto": `file:${packageRoots.proto}`,
              "@zodem/llm": `file:${packageRoots.llm}`,
              typescript: "5.9.3",
            },
          },
          null,
          2,
        ),
      );

      execSync("npm install --ignore-scripts", { cwd: workDir, stdio: "pipe" });

      writeFileSync(
        join(workDir, "consumer.ts"),
        `import { zodem, type IRMessage } from "@zodem/core";
import { createCodecs } from "@zodem/codec";
import { emitProto } from "@zodem/proto";
import { toJsonSchema } from "@zodem/llm";

const vendor = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate(value: unknown) {
      return { value };
    },
  },
};

const Msg = zodem.message("acme.t.v1.Payload", zodem.schema(vendor));
const ir: IRMessage[] = [];
const _codecs = createCodecs(ir);
const _proto = emitProto({ package: "acme.t.v1", messages: ir, services: [], imports: new Set() });
void toJsonSchema;
void Msg;
`,
      );

      writeFileSync(
        join(workDir, "tsconfig.json"),
        JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              strict: true,
              skipLibCheck: false,
              noEmit: true,
            },
            include: ["consumer.ts"],
          },
          null,
          2,
        ),
      );

      execSync("npx tsc --noEmit -p tsconfig.json", { cwd: workDir, stdio: "pipe" });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});