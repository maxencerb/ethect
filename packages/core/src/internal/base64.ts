/**
 * A text in Base64, as UTF-8, by the `btoa` of the platform. Effect's `Base64` gives the same, and is
 * 0.6 kB of every program over HTTP, for a URL with a user that almost none has.
 */
export const base64 = (text: string): string =>
  btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(""));
