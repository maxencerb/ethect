/** What the tests of the local signers share: anvil's accounts as signers, and calls to send. */
import { Effect, Redacted } from "effect";
import { encodeFunctionData } from "viem";
import { type Address, type Call, type Hex, Signer, type Tx } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { accounts } from "../../crypto/keys.ts";
import * as Probe from "../../fixtures/contracts/Probe.ts";
import * as Chain from "../../harness/chain.ts";

/** The chain id of an anvil started with no option. */
export const ANVIL = 31337;

export const [alice, bob, carol] = accounts as [
  (typeof accounts)[number],
  (typeof accounts)[number],
  (typeof accounts)[number],
];

/** The key of one of anvil's accounts, as a signer takes it. */
export const keyOf = (account: (typeof accounts)[number]) => Redacted.make(account.hex);

/** A signer over the key of anvil's first account. */
export const Alice = Signer.privateKey(keyOf(alice));

/** A transfer of some wei. */
export const pay = (to: Address.Address, value = 1n): Call.Encoded => ({ to, data: "0x", value });

/** A call of the probe. */
export const probe = (to: Address.Address, data: Hex.Hex, value = 0n): Call.Encoded => ({
  to,
  data,
  value,
});
export const set = (value: bigint) =>
  encodeFunctionData({ abi: Probe.abi, functionName: "set", args: [value] });
export const fail = encodeFunctionData({ abi: Probe.abi, functionName: "fail" });

type Request = Parameters<Signer.Sender["Service"]["submit"]>[0];

/** Hands calls to the signer in context, on anvil's chain. They need not succeed or fail as one. */
export const submit = (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  more: Partial<Request> = {},
) =>
  Signer.Sender.use((signer) =>
    signer.submit({ calls, atomic: false, from, chainId: ANVIL, ...more }),
  );

/** The same, for what is known to give hashes: a local signer gives nothing else. */
export const sent = (...args: Parameters<typeof submit>) =>
  Effect.map(submit(...args), (pending) => pending as Tx.Transactions);

/** The receipts of what was sent, in order, each once it is mined. */
export const receipts = (pending: Tx.Transactions) => Effect.forEach(pending.hashes, Chain.mined);

/** A transaction as the node has it, with the fields of every type: a test knows which it sent. */
export interface Sent {
  readonly hash: Hex.Hex;
  readonly type: string;
  readonly chainId?: number;
  readonly nonce: number;
  readonly to: Address.Address | null;
  readonly value: bigint;
  readonly input: Hex.Hex;
  readonly gas: bigint;
  readonly gasPrice?: bigint;
  readonly maxFeePerGas?: bigint;
  readonly maxPriorityFeePerGas?: bigint;
}

/** The transactions that were sent, as the node has them. */
export const transactions = (pending: Tx.Transactions) =>
  Effect.forEach(pending.hashes, (hash) =>
    Effect.map(Eth.getTransactionByHash(hash), (transaction) => transaction as unknown as Sent),
  );

/** How many transactions of an account are mined. */
export const mined = (account: Address.Address) => Eth.getTransactionCount(account, "latest");
