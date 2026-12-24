const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Bytes in base58, as Bitcoin writes them. For a key: its time grows with the square of the size.
 */
export const encode = (bytes: Uint8Array): string => {
  let left = bytes.reduce((number, byte) => number * 256n + BigInt(byte), 0n);
  let text = "";
  for (; left > 0n; left /= 58n) text = ALPHABET[Number(left % 58n)]! + text;
  const zeros = bytes.findIndex((byte) => byte !== 0);
  return "1".repeat(zeros === -1 ? bytes.length : zeros) + text;
};

/** The bytes of a text in base58, or `undefined` for any other text. */
export const decode = (text: string): Uint8Array | undefined => {
  const digits = Array.from(text, (letter) => ALPHABET.indexOf(letter));
  if (digits.includes(-1)) return undefined;
  const bytes: Array<number> = [];
  let left = digits.reduce((number, digit) => number * 58n + BigInt(digit), 0n);
  for (; left > 0n; left >>= 8n) bytes.unshift(Number(left & 255n));
  const zeros = /^1*/.exec(text)![0].length;
  return new Uint8Array([...Array<number>(zeros).fill(0), ...bytes]);
};
