/** Items between brackets, until there is more text than `room`: the rest is not written. */
const listed = <A>(
  [open, close]: string,
  items: ReadonlyArray<A>,
  write: (item: A) => string,
  room: number,
): string => {
  let text = open!;
  for (const item of items) {
    if (text.length > room) return text;
    text += text === open ? write(item) : `,${write(item)}`;
  }
  return text + close;
};

/**
 * A value as text, the same text for the same value: a `bigint` is written as
 * a string, and the fields of an object in the order of their names. It reads
 * nothing but the value, so it cannot fail. Past `room` characters, what is left
 * of a list or an object is not written.
 */
export const written = (
  value: unknown,
  within: ReadonlyArray<unknown> = [],
  room = Number.POSITIVE_INFINITY,
): string => {
  if (typeof value === "bigint") return `"${value}"`;
  // what is past the room of a long text is not written
  if (typeof value === "string") return JSON.stringify(value.slice(0, room + 1));
  // a function or a symbol is no value of a call: it is written as nothing is
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  // a value that holds itself has no end
  if (within.includes(value)) return "null";
  const inside = [...within, value];
  if (Array.isArray(value)) return listed("[]", value, (item) => written(item, inside, room), room);
  // what has a text of its own is written as that: a date, a decimal
  if ("toJSON" in value && typeof value.toJSON === "function") {
    return written(value.toJSON(), inside, room);
  }
  const fields = Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1));
  const field = ([name, held]: [string, unknown]) =>
    `${JSON.stringify(name)}:${written(held, inside, room)}`;
  return listed("{}", fields, field, room);
};

const hex = /^0x[\da-f]*$/i;

/** What ends a line, commands a terminal, or turns the text around it. */
const commands = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;

/**
 * A text that stays on its line, such characters written as escapes: what a contract or a user
 * wrote is part of a message, and adds no line to a log.
 */
export const inLine = (text: string): string =>
  text.replace(commands, (character) => {
    const escaped = JSON.stringify(character).slice(1, -1);
    return escaped === character
      ? `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
      : escaped;
  });

/**
 * A value inside a message: a struct or a list as its text, hex as it is, any other text between
 * quotes. `room` is how much of it the message shows.
 */
export const shown = (value: unknown, room = Number.POSITIVE_INFINITY): string => {
  if (typeof value === "string" && hex.test(value.slice(0, room + 1))) {
    return value.slice(0, room + 1);
  }
  return typeof value === "string" || (typeof value === "object" && value !== null)
    ? inLine(written(value, [], room))
    : String(value);
};
