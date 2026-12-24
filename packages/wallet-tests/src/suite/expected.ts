/**
 * What the suite expects: the facts of a wallet that does all its standards write, and for a
 * wallet that does something else, what it does and why. A test compares the two together with
 * what the wallet was seen to do, so nothing here can be out of date without a failure.
 */
import type { Facts } from "./Scenario.ts";
import { type FactsOf, type Name } from "./scenarios.ts";

export type Expected = { readonly [N in Name]: FactsOf<N> };

/** EIP-1193, EIP-2255, EIP-3326, EIP-5792 and EIP-6963, as they are written. */
export const standard: Expected = {
  discovery: { name: true, icon: true, listed: 1 },
  connect: { refused: "SignerRejected", after: "disconnected", account: "the first" },
  reconnect: {
    before: "reconnecting",
    after: "connected",
    account: "the first",
    sameChain: true,
  },
  account: { told: true, signs: true },
  chains: {
    known: "switched",
    unknown: "SignerError UnknownChain",
    refused: "SignerRejected",
    added: "switched",
    there: true,
  },
  permissions: { held: "eth_accounts", revoked: "revoked", told: true },
  signatures: {
    refused: "SignerRejected",
    refusedData: "SignerRejected",
    message: true,
    typedData: true,
  },
  typedElsewhere: { signed: true, there: true },
  transaction: {
    refused: "SignerRejected",
    sent: "sent",
    received: 5,
    left: 995,
    reverts: "TxReverted ERC20InsufficientBalance",
  },
  capabilities: { atomic: "supported", names: ["atomic"], everyChain: true },
  batch: {
    refused: "SignerRejected",
    signatures: 1,
    ended: "included",
    again: "included",
    deposited: 80,
  },
  atomic: { ended: "included in one" },
  batchReverts: { ended: "TxReverted ERC4626ExceededMaxDeposit", approvalKept: false },
  batchReload: { kept: "Handle", ended: "included", deposited: 40 },
  unknownBatch: { ended: "TxLost UnknownBatch" },
  elsewhere: { signatures: 1, ended: "included" },
  locked: {
    state: "disconnected",
    planned: "SignerError Disconnected",
    whileLocked: "SignerError Disconnected",
    unlocked: "SignerError Disconnected",
  },
  lockedReturn: { comesBack: "disconnected" },
  late: { moved: true, sent: "sent on the first chain" },
  answers: {
    refusedSignature: "refused: 4001",
    refusedTransaction: "refused: 4001",
    anotherAccount: "refused: 4100",
    // EIP-712 says to refuse it, and with no code: the user is asked
    typedElsewhere: "refused: 4001",
    unknownChain: "refused: 4902",
    unknownMethod: "refused: 4200",
    sendCalls: "{ id: hex }",
    callsStatus:
      "{ atomic: true, chainId: hex, id: hex, receipts: [{ blockHash: 32 bytes, blockNumber: hex, gasUsed: hex, logs: [], status: hex, transactionHash: 32 bytes }], status: number, version: string }",
    unknownBatch: "refused: 5730",
    batchElsewhere: "refused: 5710",
    unknownCapability: "refused: 5700",
    // no standard says it: what Rabby does, and the one that sends nothing on another chain
    transactionElsewhere: "refused: -32602",
  },
};

/** What a wallet does its own way in a scenario. */
export interface Difference<F extends Facts> {
  /** Why, in a sentence or two an app developer can use: the documentation shows it. */
  readonly because: string;
  /** The facts that are not those of the standard. */
  readonly facts: Partial<F>;
}

export type Differences = { readonly [N in Name]?: Difference<FactsOf<N>> };

/** The facts expected of a wallet in a scenario. */
export const of = (differences: Differences, name: Name): Facts => ({
  ...standard[name],
  ...differences[name]?.facts,
});
