export const reads = [
  "Erc20(token).balanceOf(me)",
  "Erc20(token).decimals()",
  "Erc20(token).symbol()",
  "Feed(feed).latestAnswer()",
];

export const runs = [
  {
    name: "First run",
    sent: [0, 1, 2, 3],
    caption:
      "Memory starts empty. The batching reader sends all four calls to Multicall3. The program keeps decimals for good, symbol for a day and the price for one minute.",
  },
  {
    name: "Next run",
    sent: [0],
    caption: "Memory answers three reads. Only the balance goes to the node. It has no cache rule.",
  },
  {
    name: "A minute later",
    sent: [0, 3],
    caption:
      "The price expires. The batching reader sends the balance and the price to Multicall3 in one `aggregate3` call. Decimals and symbol still come from memory.",
  },
  {
    name: "Read fresh",
    sent: [3],
    caption:
      "Read the price alone with `.pipe(Call.fresh)`. The node answers even though the minute is still running. The new price replaces the old one for a full minute.",
  },
];

export const seconds = 5;
export const stages = runs.map(({ name, sent, caption }, index) => ({
  start: index * seconds,
  name,
  title: `${sent.length} ${sent.length === 1 ? "call" : "calls"}, 1 request`,
  caption,
}));

export const example = `Call.all([\n  ${reads.join(",\n  ")},\n])`;

export function cacheMarkdown() {
  return [
    "With the batching reader at `latest`, run these four reads together.",
    "",
    "```ts",
    example,
    "```",
    "",
    ...stages.map(({ name, title, caption }) => `- **${name}** (${title}). ${caption}`),
    "",
  ];
}
