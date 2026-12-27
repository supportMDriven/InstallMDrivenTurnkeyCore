import { NULL_EXTERNAL_ID, VmObject } from "../core/view-state";

export class OverrideBindingError extends TypeError {}

export type OverrideInterpolationPart = string | { readonly column: string };

const warnedMissingColumns = new Set<string>();

export function isOverrideColumnName(column: string): boolean {
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(column);
}

export function parseOverrideInterpolation(text: string): readonly OverrideInterpolationPart[] {
  const parts: OverrideInterpolationPart[] = [];
  let offset = 0;
  for (let start = text.indexOf("${"); start !== -1; start = text.indexOf("${", offset)) {
    parts.push(text.slice(offset, start));
    const end = text.indexOf("}", start + 2);
    const column = text.slice(start + 2, end).trim();
    if (end === -1 || !isOverrideColumnName(column)) {
      throw new OverrideBindingError(`Invalid override binding in "${text}". Use \${ColumnName}, not JavaScript expressions.`);
    }
    parts.push({ column });
    offset = end + 1;
  }
  parts.push(text.slice(offset));
  return parts;
}

export function readOverrideColumn(object: VmObject | undefined, column: string): string {
  if (!object) {
    throw new OverrideBindingError(`Override column "${column}" is unavailable on the current object.`);
  }
  if (!Object.prototype.hasOwnProperty.call(object.attributes, column)) {
    if (object.id !== NULL_EXTERNAL_ID) {
      const key = JSON.stringify([object.className, column]);
      if (!warnedMissingColumns.has(key)) {
        warnedMissingColumns.add(key);
        console.warn(`Override column "${column}" is not present on ${object.vmClassId}; it may not have been streamed yet.`);
      }
    }
    return "";
  }
  const value = object.attributes[column];
  if (value === null) {
    return "";
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    throw new OverrideBindingError(`Override column "${column}" must contain a scalar value.`);
  }
  return String(value);
}

export function validateOverrideUrl(name: string, value: string, svg: boolean): void {
  if (!["href", "src"].includes(name.split(":").pop() ?? "")) {
    return;
  }
  if (svg) {
    if (value === "" || value.startsWith("#")) {
      return;
    }
  } else {
    let url: URL;
    try {
      url = new URL(value, "https://turnkey.invalid/");
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
      throw new OverrideBindingError(`Invalid override layout URL in "${name}".`);
    }
    if (["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) {
      return;
    }
  }
  throw new OverrideBindingError(`Unsupported override layout URL in "${name}".`);
}
