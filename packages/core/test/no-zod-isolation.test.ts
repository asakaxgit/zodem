import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreRoot = fileURLToPath(new URL("..", import.meta.url));
const distDir = join(coreRoot, "dist");

const collectJsFiles = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsFiles(path));
    else if (entry.name.endsWith(".js")) out.push(path);
  }
  return out;
};

describe("@zodem/core built output", () => {
  it("does not emit runtime imports from zod", () => {
    if (!existsSync(distDir)) {
      throw new Error("run pnpm build in packages/core before this test");
    }
    const zodImport = /from\s+["']zod["']/u;
    for (const file of collectJsFiles(distDir)) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(zodImport);
    }
  });
});

describe("@zodem/core without zod installed", () => {
  it("loads dist and runs schema, message, bytes, and validateWith", () => {
    if (!existsSync(join(distDir, "index.js"))) {
      throw new Error("run pnpm build in packages/core before this test");
    }

    const workDir = mkdtempSync(join(tmpdir(), "zodem-core-no-zod-"));
    try {
      writeFileSync(
        join(workDir, "package.json"),
        JSON.stringify(
          {
            name: "zodem-core-no-zod-isolation",
            private: true,
            type: "module",
            dependencies: {
              "@standard-schema/spec": "1.1.0",
              "@zodem/core": `file:${coreRoot}`,
            },
          },
          null,
          2,
        ),
      );

      execSync("npm install --ignore-scripts", { cwd: workDir, stdio: "pipe" });

      writeFileSync(
        join(workDir, "run.mjs"),
        `import { zodem, validateWith, safeValidateWith } from "@zodem/core";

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
console.log("ok", Msg.vendor["~standard"].vendor, typeof zodem.schema);
`,
      );

      const output = execFileSync(process.execPath, [join(workDir, "run.mjs")], {
        cwd: workDir,
        encoding: "utf8",
        env: { ...process.env, NODE_PATH: undefined },
      });
      expect(output.trim()).toBe("ok test function");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});