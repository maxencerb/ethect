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
      [0, "Collect three token reads"],
      [2.5, "Encode the calls with `aggregate3`"],
      [5.05, "Send one `eth_call`"],
      [6.5, "Run the calls at the same block"],
      [9, "Return one response"],
      [10.75, "Decode the results in input order"],
      [13, "One request · three values"],
    ],
    done: "The result is USDC, 6 decimals and a balance of `42191050n` in raw token units.",
    link: "Batching guide",
    href: "/reference/call/all/#under-the-hood",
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
      [0, "Prepare the transfer"],
      [1.3, "The wallet signs the transfer"],
      [3.1, "Submit the signed transaction"],
      [4.6, "Hash returned · still pending"],
      [6.7, "Wait for block inclusion"],
      [7.85, "Included in block 21004114"],
      [8.25, "Fetch the receipt"],
      [9.82, "`Tx.send` returns the receipt"],
    ],
    done: "The hash `0x9f3c…e21a` identifies the transaction. The receipt shows it landed in block `21004114`.",
    link: "Transaction guide",
    href: "/guides/transactions/",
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
      [0, "Prepare a vault deposit"],
      [1.55, "Ask the wallet to sign"],
      [3.25, "The user declines the request"],
      [4.2, "The wallet returns `SignerRejected`"],
      [6.3, "`catchTag` handles this failure"],
      [8.2, "Return a message · nothing sent"],
    ],
    done: "The result is “You declined to sign”. No transaction was broadcast.",
    link: "Error handling",
    href: "/guides/errors/#catch-by-tag",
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
      [0, "Attempt 1 · read the balance"],
      [1.15, "First read failed · wait 250 ms"],
      [2.65, "Attempt 2 · retry the read"],
      [3.8, "Second read failed · wait 500 ms"],
      [6.8, "Attempt 3 · retry the read"],
      [7.95, "Balance returned · stop retrying"],
    ],
    done: "The third read returns `2000000000000000000n` wei (2 ETH). The policy allows at most two retries and only applies to this read.",
    link: "Retry policy",
    href: "/guides/errors/#the-node-not-the-contract",
  },
] as const;

export type Run = (typeof runs)[number];
