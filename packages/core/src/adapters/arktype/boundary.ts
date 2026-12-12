import { type as arkType } from "arktype";
import type { StandardSchemaV1 } from "@standard-schema/spec";

export interface ArkObjectEntry {
  readonly key: string;
  readonly value: unknown;
}

export interface ArkObjectJson {
  readonly domain?: "object";
  readonly required?: readonly ArkObjectEntry[];
  readonly optional?: readonly ArkObjectEntry[];
  readonly index?: readonly { readonly signature: unknown; readonly value: unknown }[];
  readonly sequence?: unknown;
  readonly proto?: string;
}

/** ArkType `Type` is a Standard Schema callable; spec typing does not model the intersection. */
export interface ArktypeSchemaView {
  readonly "~standard": StandardSchemaV1["~standard"];
  readonly kind: string;
  readonly json: unknown;
  readonly get: (key: string) => ArktypeSchemaView;
}

type ArktypeTypeCallable = ArktypeSchemaView & ((input: unknown) => unknown);

export const arktypeSchemaView = (schema: StandardSchemaV1): ArktypeSchemaView => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: ArkType `Type` is callable — StandardSchemaV1 typing does not include `function`.
  const fn = schema as unknown as ArktypeTypeCallable;
  if (typeof fn !== "function") {
    throw new Error("expected ArkType Type");
  }
  if (fn["~standard"].vendor !== "arktype") {
    throw new Error("expected ArkType vendor");
  }
  if (!("kind" in fn) || !("json" in fn) || typeof fn.get !== "function") {
    throw new Error("expected ArkType Type with kind/json/get");
  }
  return fn;
};

export const arktypeFromDef = (def: string): ArktypeSchemaView => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: ArkType accepts dynamic string defs at this adapter boundary only.
  return arktypeSchemaView(arkType(def as never));
};

const isArkObjectJson = (json: unknown): json is ArkObjectJson => {
  if (typeof json !== "object" || json === null || !("domain" in json)) return false;
  return json.domain === "object";
};

export const arkObjectJson = (view: ArktypeSchemaView): ArkObjectJson | undefined => {
  const json = view.json;
  if (isArkObjectJson(json)) {
    return json;
  }
  return undefined;
};

export const arktypeIsDiscriminatedObject = (json: ArkObjectJson): boolean => {
  return (json.required ?? []).some((e) => /^kind:/u.test(e.key));
};

/** Re-parse ArkType JSON into a live `Type` node (ArkType has no public branch picker). */
const stringJsonToDef = (json: Record<string, unknown>) => {
  if (json.domain !== "string") return undefined;
  let label = "string";
  if (typeof json.minLength === "number") label += `>=${json.minLength}`;
  if (typeof json.maxLength === "number") label += `<=${json.maxLength}`;
  return label;
};

const numberJsonToDef = (json: Record<string, unknown>) => {
  if (json.domain !== "number") return undefined;
  let label = "number";
  if (json.divisor === 1) label += ".integer";
  if (typeof json.min === "number") label += `>=${json.min}`;
  if (typeof json.max === "number") label += `<=${json.max}`;
  return label;
};

export const arktypeFromJsonValue = (value: unknown): ArktypeSchemaView => {
  if (typeof value === "string") {
    return arktypeFromDef(value);
  }
  const domain = domainJsonOf(value);
  if (domain) {
    const stringDef = stringJsonToDef(domain);
    if (typeof stringDef === "string") {
      return arktypeFromDef(stringDef);
    }
    const numeric = numberJsonToDef(domain);
    if (typeof numeric === "string") {
      return arktypeFromDef(numeric);
    }
  }
  return materializeArktypeJson(value);
};

export const materializeArktypeJson = (json: unknown): ArktypeSchemaView => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: ArkType `type()` accepts internal JSON blobs; only called from the adapter boundary.
  return arktypeSchemaView(arkType(json as never) as StandardSchemaV1);
};

export const arktypeViewFromIdentity = (identity: object): ArktypeSchemaView => {
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: walker cache keys are ArkType `Type` instances stored as `object`.
  return arktypeSchemaView(identity as StandardSchemaV1);
};

export const domainJsonOf = (json: unknown): Record<string, unknown> | undefined => {
  if (typeof json === "object" && json !== null && !Array.isArray(json)) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: plain object JSON nodes from ArkType introspection.
    return json as Record<string, unknown>;
  }
  return undefined;
};