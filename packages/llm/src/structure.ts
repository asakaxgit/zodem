import { schemaIdentity, ZodemError } from "@zodem/core";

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

const asFieldVendor = (field: unknown): object => {
  if (typeof field !== "object" || field === null) {
    throw new ZodemError("expected object field vendor");
  }
  return schemaIdentity(field);
};

/** Lists object properties on a vendor schema when the runtime exposes them (Zod `.shape`, Valibot `.entries`, ArkType `.get`). */
export const listObjectFields = (vendor: object): ObjectField[] | undefined => {
  const vendorId = standardVendorId(vendor);

  if (vendorId === "zod" && "shape" in vendor && isRecord(vendor.shape)) {
    const out: ObjectField[] = [];
    for (const [key, field] of Object.entries(vendor.shape)) {
      out.push({ key, vendor: asFieldVendor(field) });
    }
    return out;
  }

  if (vendorId === "valibot" && isRecord(vendor) && vendor.type === "object" && isRecord(vendor.entries)) {
    const out: ObjectField[] = [];
    for (const [key, field] of Object.entries(vendor.entries)) {
      out.push({ key, vendor: asFieldVendor(field) });
    }
    return out;
  }

  if (vendorId === "arktype" && isArktypeRoot(vendor)) {
    const json = vendor.json;
    if (!isRecord(json) || json.domain !== "object") return undefined;
    const out: ObjectField[] = [];
    const required = Array.isArray(json.required) ? json.required : [];
    const optional = Array.isArray(json.optional) ? json.optional : [];
    for (const entry of [...required, ...optional]) {
      if (!isRecord(entry) || typeof entry.key !== "string") continue;
      const child = vendor.get(entry.key);
      if (typeof child !== "object" || child === null) continue;
      out.push({ key: entry.key, vendor: child });
    }
    return out;
  }

  return undefined;
};

/** Element vendor for array-like schemas, when exposed by the runtime. */
export const getArrayElementVendor = (vendor: object): object | undefined => {
  const vendorId = standardVendorId(vendor);

  if (vendorId === "zod" && "element" in vendor) {
    const element = vendor.element;
    if (typeof element === "object" && element !== null) {
      return schemaIdentity(element);
    }
  }

  if (vendorId === "valibot" && isRecord(vendor) && vendor.type === "array" && typeof vendor.item === "object" && vendor.item !== null) {
    return vendor.item;
  }

  if (vendorId === "arktype" && isArktypeRoot(vendor)) {
    const json = vendor.json;
    if (isRecord(json) && "sequence" in json) {
      const element = vendor.get(0);
      if (typeof element === "object" && element !== null && "~standard" in element) {
        return element;
      }
    }
  }

  return undefined;
};