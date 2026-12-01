// Who a request of a `<Requests>` list is sent to, and the name each has when a row gives none.
// `src/lib/page-markdown.ts` reads the same names for the Markdown outputs.
export const ACTORS = {
  node: "your node",
  wallet: "the wallet",
  program: "your program",
  other: "",
} as const;

export type Actor = keyof typeof ACTORS;
