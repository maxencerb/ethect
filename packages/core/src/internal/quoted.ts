/**
 * What a message shows of a value it was given: its first hundred characters. A message is read by
 * a person and kept in logs, and the value may be megabytes of calldata.
 */
export const quoted = (given: unknown): string => {
  const text = String(given);
  return text.length > 100 ? `${text.slice(0, 100)}…` : text;
};
