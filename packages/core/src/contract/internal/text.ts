/** A value as a message shows it: a struct or a list as its text, anything else as it is. */
export const shown = (value: unknown): string =>
  typeof value === "object" && value !== null ? written(value) : String(value);

/**
 * A value as text, the same text for the same value: a `bigint` is written as
 * a string, and the fields of an object in the order of their names. It reads
 * nothing but the value, so it cannot fail.
 */
export const written = (value: unknown, within: ReadonlyArray<unknown> = []): string => {
  if (typeof value === "bigint") return `"${value}"`;
  // a function or a symbol is no value of a call: it is written as nothing is
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  // a value that holds itself has no end
  if (within.includes(value)) return "null";
  const inside = [...within, value];
  if (Array.isArray(value)) return `[${value.map((item) => written(item, inside)).join(",")}]`;
  // what has a text of its own is written as that: a date, a decimal
  if ("toJSON" in value && typeof value.toJSON === "function") {
    return written(value.toJSON(), inside);
  }
  const fields = Object.entries(value)
    .sort(([one], [other]) => (one < other ? -1 : 1))
    .map(([name, field]) => `${JSON.stringify(name)}:${written(field, inside)}`);
  return `{${fields.join(",")}}`;
};
