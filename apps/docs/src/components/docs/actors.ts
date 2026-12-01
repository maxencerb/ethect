// Who a request of a `<Requests>` list is sent to, and the name each has when a row gives none.
// `src/lib/page-markdown.ts` reads the same names for the Markdown outputs.
export const ACTORS = {
  node: "your node",
  wallet: "the wallet",
  // Who signs, when a page does not say which: a wallet, or a key held by your program.
  signer: "the signer",
  program: "your program",
  other: "",
} as const;

export type Actor = keyof typeof ACTORS;

/**
 * A row is set on one line when both fit: its request in a column, and what it is for beside
 * it. Past these lengths, in characters, the request takes the width of the list and what it
 * is for goes under it.
 */
export const WIDE = { method: 36, note: 64 };
