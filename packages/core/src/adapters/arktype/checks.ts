import type { IntrospectedCheck } from "../types.js";

interface PatternEntry {
  readonly rule: string;
  readonly flags?: string;
}

const readPatternEntry = (value: unknown): PatternEntry | undefined => {
  if (typeof value === "object" && value !== null && "rule" in value && typeof value.rule === "string") {
    return { rule: value.rule, flags: "flags" in value && typeof value.flags === "string" ? value.flags : undefined };
  }
  return undefined;
};

/** Map ArkType domain JSON constraints to walker checks (adapter-local). */
export const arkChecksFromDomainJson = (json: Record<string, unknown>): IntrospectedCheck[] => {
  const out: IntrospectedCheck[] = [];
  if (json.domain === "string") {
    if (typeof json.minLength === "number") out.push({ kind: "min_length", minimum: json.minLength });
    if (typeof json.maxLength === "number") out.push({ kind: "max_length", maximum: json.maxLength });
  }
  if (typeof json.min === "number" || typeof json.min === "bigint") {
    out.push({ kind: "greater_than", value: json.min, inclusive: true });
  }
  if (typeof json.max === "number" || typeof json.max === "bigint") {
    out.push({ kind: "less_than", value: json.max, inclusive: true });
  }
  if (json.divisor === 1) {
    out.push({ kind: "number_format", format: "safeint" });
  }
  const pattern = json.pattern;
  if (Array.isArray(pattern)) {
    const entry = readPatternEntry(pattern[0]);
    if (entry) {
      const meta = typeof json.meta === "object" && json.meta !== null && "format" in json.meta && typeof json.meta.format === "string"
        ? json.meta.format
        : "regex";
      out.push({ kind: "string_format", format: meta, pattern: new RegExp(entry.rule, entry.flags ?? "") });
    }
  }
  return out;
};