/**
 * The interactive examples of the landing page: a program, the story its scene plays
 * (`motion/example-motion.ts`), and the cues under it. A cue is the second it starts at, its
 * caption and the line of the program it lights.
 */
export const runs = [
  {
    id: "batch",
    api: "Call.all",
    label: "Batch reads",
    icon: "layers",
    title: "Three reads in one request",
    description:
      "With Multicall3, one `eth_call` reads the token symbol, decimals and balance at the same block. `Call.all` decodes the values in input order.",
    file: "holding.ts",
    code: `import { type Address, Call, Erc20 } from "@ethect/core";

const holding = (
  token: Address.Address,
  me: Address.Address,
) =>
  Call.all({
    symbol: { to: token, data: Erc20.symbol() },
    decimals: { to: token, data: Erc20.decimals() },
    balance: { to: token, data: Erc20.balanceOf(me) },
  });`,
    duration: 14,
    cues: [
      [0, "Collect three token reads", 7],
      [2.5, "Encode the calls with `aggregate3`", 7],
      [5.05, "Send one `eth_call`", 7],
      [6.5, "Run the calls at the same block", 7],
      [9, "Return one response", 7],
      [10.75, "Decode the results in input order", 8],
      [13, "One request · three values", 7],
    ],
    done: "The result is USDC, 6 decimals and a balance of `42191050n` in raw token units.",
    link: "Batching guide",
    href: "/reference/call/all#under-the-hood",
  },
  {
    id: "send",
    api: "Tx.send",
    label: "Send tokens",
    icon: "arrow",
    title: "From signature to receipt",
    description:
      "Here the wallet signs and submits the transfer. The node returns a hash while the transaction is pending. `Tx.send` waits for the receipt after block inclusion.",
    file: "transfer.ts",
    code: `import { type Address, Erc20, Tx } from "@ethect/core";

const transfer = (
  token: Address.Address,
  to: Address.Address,
  amount: bigint,
) =>
  Tx.send({
    to: token,
    data: Erc20.transfer(to, amount),
  });`,
    duration: 11,
    cues: [
      [0, "Prepare the transfer", 10],
      [1.3, "The wallet signs the transfer", 8],
      [3.1, "Submit the signed transaction", 8],
      [4.6, "Hash returned · still pending", 8],
      [6.7, "Wait for block inclusion", 8],
      [7.85, "Included in block 21004114", 8],
      [8.25, "Fetch the receipt", 8],
      [9.82, "`Tx.send` returns the receipt", 8],
    ],
    done: "The hash `0x9f3c…e21a` identifies the transaction. The receipt shows it landed in block `21004114`.",
    link: "Transaction guide",
    href: "/guides/transactions",
  },
  {
    id: "reject",
    api: "Effect.catchTag",
    label: "Handle rejection",
    icon: "shield",
    title: "When the wallet says no",
    description:
      "Decline the deposit in the wallet and nothing gets broadcast. `Effect.catchTag` turns `SignerRejected` into a message and leaves other failures for the caller.",
    file: "deposit.ts",
    code: `import { type Address, Erc4626, Tx } from "@ethect/core";
import { Effect } from "effect";

const deposit = (
  vault: Address.Address,
  me: Address.Address,
  amount: bigint,
) => {
  const data = Erc4626.deposit(amount, me);
  return Tx.send({ to: vault, data }).pipe(
    Effect.catchTag("SignerRejected", () =>
      Effect.succeed("You declined to sign")),
  );
};`,
    duration: 10,
    cues: [
      [0, "Prepare a vault deposit", 9],
      [1.55, "Ask the wallet to sign", 10],
      [3.25, "The user declines the request", 10],
      [4.2, "ethect reports `SignerRejected`", 11],
      [6.3, "`catchTag` handles this failure", 11],
      [8.2, "Return a message · nothing sent", 12],
    ],
    done: "The result is “You declined to sign”. No transaction was broadcast.",
    link: "Error handling",
    href: "/guides/errors#catch-by-tag",
  },
  {
    id: "retry",
    api: "Effect.retry",
    label: "Retry a read",
    icon: "retry",
    title: "Retry with exponential backoff",
    description:
      "Only a `TransportError` triggers a retry. The first two balance reads fail. The program waits 250 ms, then 500 ms, and the third and final attempt succeeds.",
    file: "balance.ts",
    code: `import { type Address, Call } from "@ethect/core";
import { Effect, Schedule } from "effect";

const balance = (me: Address.Address) =>
  Call.read(Call.balance(me)).pipe(
    Effect.retry({
      while: (error) => error._tag === "TransportError",
      schedule: Schedule.exponential("250 millis"),
      times: 2,
    }),
  );`,
    duration: 10,
    cues: [
      [0, "Attempt 1 · read the balance", 5],
      [1.15, "First read failed · wait 250 ms", 8],
      [2.65, "Attempt 2 · retry the read", 5],
      [3.8, "Second read failed · wait 500 ms", 8],
      [6.8, "Attempt 3 · retry the read", 5],
      [7.95, "Balance returned · stop retrying", 5],
    ],
    done: "The third read returns `2000000000000000000n` wei (2 ETH). The policy allows at most two retries and only applies to this read.",
    link: "Retry policy",
    href: "/guides/errors#the-node-not-the-contract",
  },
  {
    id: "watch",
    api: "Block.watch",
    label: "Watch blocks",
    icon: "pulse",
    title: "Three blocks over one WebSocket",
    description:
      "With a WebSocket transport, `Block.watch` subscribes before it reads the latest block. The node pushes each new head over the same connection.",
    file: "blocks.ts",
    code: `import { Block } from "@ethect/core";
import { Stream } from "effect";

const heights = Block.watch.pipe(
  Stream.take(3),
  Stream.map((head) => head.number),
  Stream.runCollect,
);`,
    duration: 18,
    cues: [
      [0, "Subscribe to `newHeads`", 4],
      [3, "Receive subscription ID `0x7`", 4],
      [6, "Ask for the latest block", 4],
      [7.4, "Read block 104", 6],
      [9, "Skip a queued copy of block 104", 4],
      [12, "Receive block 105 over the socket", 6],
      [13.5, "Receive block 106 over the socket", 6],
      [15, "Stop after three distinct heads", 5],
      [17, "Unsubscribed · three heights collected", 7],
    ],
    done: "The stream collects `[104n, 105n, 106n]`. The last watcher stops, so the transport sends `eth_unsubscribe` with the original ID.",
    link: "Block guide",
    href: "/reference/block#under-the-hood",
  },
] as const;

export type Run = (typeof runs)[number];
