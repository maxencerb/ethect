export const portfolioSizes = [3, 20, 500] as const;
export const initialSize = 500;
export const duration = 14;
export const block = "26534066";
export const balances = ["42191050n", "337290488n", "14372082162212001768n"];

export const stages = [
  {
    start: 0,
    name: "Collect",
    title: "Collect the reads",
    caption: (tokens: number) =>
      `Your program builds ${tokens + 1} calls locally: one for the block number and one for each of the ${tokens} token balances.`,
    trace: (tokens: number) => `Call.all([Call.blockNumber, …${tokens} balance reads])`,
  },
  {
    start: 2.5,
    name: "Aggregate",
    title: "Pack the calls into one request",
    caption: (tokens: number) =>
      `Ethect encodes the ${tokens + 1} calls as one aggregate3 payload. It sends the node a single eth_call to Multicall3.`,
    trace: () => 'eth_call({ to: Multicall3, data: aggregate3(…) }, "latest")',
  },
  {
    start: 6.5,
    name: "Execute",
    title: "Read from the same block",
    caption: (tokens: number) =>
      `The node runs Multicall3 at the latest block. Its getBlockNumber() identifies the block used for all ${tokens} balances.`,
    trace: (tokens: number) => `aggregate3([getBlockNumber(), balanceOf(user) × ${tokens}])`,
  },
  {
    start: 9,
    name: "Decode",
    title: "Unpack in order",
    caption: (tokens: number) =>
      `One response carries ${tokens + 1} encoded results. Ethect decodes the block number first, then the ${tokens} balances in token order.`,
    trace: (tokens: number) =>
      `[${block}n, ${balances[0]}, ${balances[1]}, ${tokens === 3 ? balances[2] : `…${tokens - 2} more`}]`,
  },
];

export const totals = portfolioSizes.map(
  (tokens) =>
    `${tokens} tokens: ${tokens + 1} inner calls → 1 eth_call → ${tokens + 1} decoded values.`,
);

export function portfolioMarkdown(): string[] {
  return [
    "",
    ...totals.map((line) => `- ${line}`),
    "",
    `**With ${initialSize} tokens:**`,
    "",
    ...stages.map(
      (stage, index) =>
        `${index + 1}. **${stage.title}.** ${stage.caption(initialSize)} \`${stage.trace(initialSize)}\``,
    ),
    "",
  ];
}
