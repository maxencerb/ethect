/** What does not show in a text: a control, a space of no width, half a character. */
const HIDDEN = /\p{C}/gu;

/**
 * What a message shows of a value it was given: its first characters, a hundred of them unless
 * `most` says otherwise. A message is read by a person and kept in logs, and the value may be
 * megabytes of calldata. What does not show is written as its code: it may be why the value was
 * refused, and it could end the line of a log or turn its text around.
 */
export const quoted = (given: unknown, most = 100): string => {
  const text = String(given);
  return (text.length > most ? `${text.slice(0, most)}…` : text).replace(
    HIDDEN,
    (hidden) => `<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`,
  );
};
