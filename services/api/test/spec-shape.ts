import { loadSpec } from "../apps/api/src/openapi.js";

// Checks a reply against a schema in spec/openapi.yaml: required fields, types, enums, refs, oneOf/anyOf/allOf.
// Extra fields are allowed. Returns what is wrong, empty when the reply matches. The apps decode what the spec
// says, so a reply that fails here is one the apps cannot read.

type Json = Record<string, any>;

const schemas: Json = loadSpec().components.schemas;

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function check(schema: Json, value: unknown, at: string): string[] {
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.split("/").pop() as string;
    if (!schemas[name]) return [`${at}: spec has no schema ${name}`];
    return check(schemas[name], value, at);
  }
  if (Array.isArray(schema.allOf)) {
    const problems = schema.allOf.flatMap((part: Json) => check(part, value, at));
    if (problems.length) return problems;
  }
  for (const key of ["oneOf", "anyOf"] as const) {
    if (Array.isArray(schema[key])) {
      const results = schema[key].map((part: Json) => check(part, value, at));
      if (!results.some((problems: string[]) => problems.length === 0))
        return [`${at}: matches none of ${key}: ${results.map((p: string[]) => p[0]).join(" | ")}`];
    }
  }
  if (schema.type !== undefined) {
    const allowed: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (schema.nullable) allowed.push("null");
    const actual = typeOf(value);
    const ok = allowed.includes(actual) || (actual === "integer" && allowed.includes("number"));
    if (!ok) return [`${at}: expected ${allowed.join("|")}, got ${actual}`];
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return [`${at}: ${JSON.stringify(value)} not in enum`];
  const problems: string[] = [];
  if (typeOf(value) === "object") {
    const object = value as Json;
    for (const name of schema.required ?? []) {
      if (!(name in object) || object[name] === undefined) problems.push(`${at}.${name}: missing`);
    }
    for (const [name, child] of Object.entries<Json>(schema.properties ?? {})) {
      if (object[name] !== undefined) problems.push(...check(child, object[name], `${at}.${name}`));
    }
  }
  if (typeOf(value) === "array" && schema.items) {
    (value as unknown[]).forEach((item, index) => problems.push(...check(schema.items, item, `${at}[${index}]`)));
  }
  return problems;
}

export function specProblems(schemaName: string, value: unknown): string[] {
  if (!schemas[schemaName]) return [`spec has no schema ${schemaName}`];
  // Round-trip through JSON so Dates and undefined look as they do on the wire.
  return check(schemas[schemaName], JSON.parse(JSON.stringify(value)), schemaName);
}
