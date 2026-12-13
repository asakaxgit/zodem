import { schemaIdentity, ZodemError } from "@zodem/core";
import { structureVendorFor } from "./structure-vendor.js";

export interface ObjectField {
  key: string;
  vendor: object;
}

const isRecord = (v: unknown): v is Record<string, unknown> => {
  return typeof v === "object" && v !== null && !Array.isArray(v);
};

const standardVendorId = (vendor: object): string | undefined => {
  if (!("~standard" in vendor)) return undefined;
  const standard = vendor["~standard"];
  if (typeof standard !== "object" || standard === null) return undefined;
  if (!("vendor" in standard)) return undefined;
  const id = standard.vendor;
  return typeof id === "string" ? id : undefined;
};

interface ArktypeRoot {
  json: unknown;
  get: (key: string | number) => unknown;
}

const isArktypeRoot = (vendor: object): vendor is object & ArktypeRoot => {
  return "json" in vendor && "get" in vendor && typeof vendor.get === "function";
};

const isFieldVendorRef = (field: unknown): field is object => {
  return (typeof field === "object" && field !== null) || typeof field === "function";
};

const asFieldVendor = (field: unknown): object => {
  if (!isFieldVendorRef(field)) {
    throw new ZodemError("expected object field vendor");
  }
  return schemaIdentity(field);
};

type StructureVendorId = "zod" | "valibot" | "arktype";

const listZodObjectFields = (structureVendor: object): ObjectField[] | undefined => {
  if (!("shape" in structureVendor) || !isRecord(structureVendor.shape)) return undefined;
  const out: ObjectField[] = [];
  for (const [key, field] of Object.entries(structureVendor.shape)) {
    out.push({ key, vendor: asFieldVendor(field) });
  }
  return out;
};

const listValibotObjectFields = (structureVendor: object): ObjectField[] | undefined => {
  if (!isRecord(structureVendor) || structureVendor.type !== "object" || !isRecord(structureVendor.entries)) {
    return undefined;
  }
  const out: ObjectField[] = [];
  for (const [key, field] of Object.entries(structureVendor.entries)) {
    out.push({ key, vendor: asFieldVendor(field) });
  }
  return out;
};

const listArktypeObjectFields = (structureVendor: object): ObjectField[] | undefined => {
  if (!isArktypeRoot(structureVendor)) return undefined;
  const json = structureVendor.json;
  if (!isRecord(json) || json.domain !== "object") return undefined;
  const out: ObjectField[] = [];
  const required = Array.isArray(json.required) ? json.required : [];
  const optional = Array.isArray(json.optional) ? json.optional : [];
  for (const entry of [...required, ...optional]) {
    if (!isRecord(entry) || typeof entry.key !== "string") continue;
    const child = structureVendor.get(entry.key);
    if (!isFieldVendorRef(child)) continue;
    out.push({ key: entry.key, vendor: schemaIdentity(child) });
  }
  return out;
};

const OBJECT_FIELD_HANDLERS = {
  zod: listZodObjectFields,
  valibot: listValibotObjectFields,
  arktype: listArktypeObjectFields,
} satisfies Record<StructureVendorId, (vendor: object) => ObjectField[] | undefined>;

const getZodArrayElement = (structureVendor: object): object | undefined => {
  if (!("element" in structureVendor)) return undefined;
  const element = structureVendor.element;
  if (typeof element === "object" && element !== null) {
    return schemaIdentity(element);
  }
  return undefined;
};

const getValibotArrayElement = (structureVendor: object): object | undefined => {
  if (!isRecord(structureVendor) || structureVendor.type !== "array") return undefined;
  if (typeof structureVendor.item !== "object" || structureVendor.item === null) return undefined;
  return structureVendor.item;
};

const getArktypeArrayElement = (structureVendor: object): object | undefined => {
  if (!isArktypeRoot(structureVendor)) return undefined;
  const json = structureVendor.json;
  if (!isRecord(json) || !("sequence" in json)) return undefined;
  const element = structureVendor.get(0);
  if (isFieldVendorRef(element) && "~standard" in element) {
    return schemaIdentity(element);
  }
  return undefined;
};

const ARRAY_ELEMENT_HANDLERS = {
  zod: getZodArrayElement,
  valibot: getValibotArrayElement,
  arktype: getArktypeArrayElement,
} satisfies Record<StructureVendorId, (vendor: object) => object | undefined>;

const isStructureVendorId = (id: string): id is StructureVendorId =>
  id === "zod" || id === "valibot" || id === "arktype";

/** Lists object properties on a vendor schema when the runtime exposes them (Zod `.shape`, Valibot `.entries`, ArkType `.get`). */
export const listObjectFields = (vendor: object): ObjectField[] | undefined => {
  const structureVendor = structureVendorFor(vendor);
  const vendorId = standardVendorId(structureVendor);
  if (vendorId === undefined || !isStructureVendorId(vendorId)) return undefined;
  return OBJECT_FIELD_HANDLERS[vendorId](structureVendor);
};

/** Element vendor for array-like schemas, when exposed by the runtime. */
export const getArrayElementVendor = (vendor: object): object | undefined => {
  const structureVendor = structureVendorFor(vendor);
  const vendorId = standardVendorId(structureVendor);
  if (vendorId === undefined || !isStructureVendorId(vendorId)) return undefined;
  return ARRAY_ELEMENT_HANDLERS[vendorId](structureVendor);
};