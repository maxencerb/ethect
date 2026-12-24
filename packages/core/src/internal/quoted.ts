/**
 * What a message shows of a value it was given: its first hundred characters. A message is read by
 * a person and kept in logs, and the value may be megabytes of calldata.
 */
export const quoted = (given: unknown): string => {
  const text = String(given);
  return text.length > 100 ? `${text.slice(0, 100)}…` : text;
};

/** What does not show in a text: a control, a space of no width, half a character. */
const HIDDEN = /\p{C}/gu;

/**
 * What a message shows of a text a person typed or pasted: its first characters, and by its number
 * what does not show, which is what they have to find.
 */
export const typed = (text: string, most: number): string => {
  const start = text.length > most ? `${text.slice(0, most)}…` : text;
  return start.replace(
    HIDDEN,
    (hidden) => `<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`,
  );
};
