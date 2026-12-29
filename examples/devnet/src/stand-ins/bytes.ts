/** What a window posts to another, as text and back: Coinbase's messages hold bytes. */
export const write = (message: unknown): string =>
  JSON.stringify(message, (_, value) =>
    value instanceof ArrayBuffer
      ? { buffer: [...new Uint8Array(value)] }
      : value instanceof Uint8Array
        ? { bytes: [...value] }
        : value,
  );

export const read = (text: string): unknown =>
  JSON.parse(text, (_, value) =>
    Array.isArray(value?.buffer)
      ? Uint8Array.from(value.buffer).buffer
      : Array.isArray(value?.bytes)
        ? Uint8Array.from(value.bytes)
        : value,
  );
