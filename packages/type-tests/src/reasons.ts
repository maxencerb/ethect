/** Why something failed, as an application catches it: by the reason of the failure. */
import {
  Abi,
  type Address,
  Delegation,
  type Hash,
  type Hex,
  Rlp,
  type RpcError,
  Signature,
  type Signer,
  Tx,
} from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { Safe, type SafeQueue } from "@ethect/core/safe";
import { type DateTime, Effect } from "effect";
import { expectType, type Same } from "./assert.js";

declare const call: { readonly to: Address.Address; readonly value: bigint };
declare const pending: Tx.Pending;
declare const hash: Hash.Hash;
declare const signed: Safe.Transaction;

// --- a value that its Solidity type does not hold ---
export const shares = (amount: bigint) =>
  Abi.encode(Abi.uint128, amount).pipe(
    Effect.catchReason("AbiError", "OutOfRange", (reason, error) => {
      expectType<Same<typeof reason, { readonly _tag: "OutOfRange" }>>();
      expectType<Same<typeof error.message, string>>();
      return Effect.succeed("too big" as const);
    }),
  );
// @ts-expect-error a reason that does not exist
shares(1n).pipe(Effect.catchReason("AbiError", "TooLarge", () => Effect.void));

// --- a send: the wallet or the network refused ---
export const sent = Tx.send(call).pipe(
  Effect.catchReason("SignerError", "InsufficientFunds", (reason, error) => {
    expectType<Same<typeof reason, { readonly _tag: "InsufficientFunds" }>>();
    expectType<Same<typeof error.message, string>>();
    return Effect.succeed("Not enough ETH for this and its network fee" as const);
  }),
);
expectType<
  Same<
    Exclude<Effect.Success<typeof sent>, { readonly transactionHash: Hash.Hash }>,
    "Not enough ETH for this and its network fee"
  >
>();
// the other reasons are still there
expectType<
  Same<Extract<Effect.Error<typeof sent>, { readonly _tag: "SignerError" }>, Signer.Error>
>();
// @ts-expect-error a reason that does not exist
Tx.send(call).pipe(Effect.catchReason("SignerError", "InsufficientFund", () => Effect.void));
// @ts-expect-error a failure that does not exist
Tx.send(call).pipe(Effect.catchReason("SignerFailure", "InsufficientFunds", () => Effect.void));

// several of them. The one that carries something has it, and it is not optional
export const several = Tx.send(call).pipe(
  Effect.catchReasons("SignerError", {
    InsufficientFunds: () => Effect.succeed("no ETH" as const),
    MissingNonce: ({ nonce }) => {
      expectType<Same<typeof nonce, number>>();
      return Effect.succeed(nonce);
    },
  }),
);
expectType<Same<Extract<Effect.Success<typeof several>, string | number>, "no ETH" | number>>();

// what is left when every other reason is handled too: the failure is out of the type
export const handled = Tx.send(call).pipe(
  Effect.catchReason(
    "TxUnsupported",
    "Creation",
    () => Effect.succeed("deploys nothing" as const),
    (reason) => {
      expectType<Same<typeof reason._tag, Exclude<Tx.Unsupported["reason"]["_tag"], "Creation">>>();
      return Effect.succeed(reason._tag);
    },
  ),
);
expectType<Same<Extract<Effect.Error<typeof handled>, Tx.Unsupported>, never>>();

// --- a wait: what the reason carries is in it, and on no other ---
export const waited = Tx.wait(pending).pipe(
  Effect.catchReason("TxLost", "UnknownTransaction", ({ nonce }, lost) => {
    expectType<Same<typeof nonce, number | undefined>>();
    expectType<Same<typeof lost.pending, Tx.Pending | undefined>>();
    return nonce === undefined ? Effect.fail(lost) : Tx.send(call, { fields: { nonce } });
  }),
  Effect.catchReason("TxLost", "NonceTaken", ({ replacedBy, sameCalls }) => {
    expectType<Same<typeof replacedBy, Hash.Hash | undefined>>();
    expectType<Same<typeof sameCalls, false | undefined>>();
    return Effect.succeed(replacedBy);
  }),
  Effect.catchReason("TxDropped", "Cancelled", (_, { replacedBy }) => Effect.succeed(replacedBy)),
);
export const ofAHash = Tx.wait(hash).pipe(
  Effect.catchReasons("TxLost", {
    Unanswered: () => Effect.succeed("look in the wallet" as const),
    UnknownBatch: () => Effect.succeed("another wallet" as const),
  }),
);
export const nowhere = (lost: Tx.Lost) =>
  // @ts-expect-error the nonce is of a transaction the node does not know, and of no other loss
  lost.nonce;

// --- a Safe: each of its failures ---
export const proposed = Safe.propose(signed).pipe(
  Effect.catchReason("SafeError", "NotAnOwner", () => Effect.succeed("not an owner" as const)),
  Effect.catchReason("SafeQueueError", "RateLimited", ({ retryAt }, error) => {
    expectType<Same<typeof retryAt, DateTime.Utc | undefined>>();
    expectType<Same<typeof error.mayHaveIt, boolean | undefined>>();
    return Effect.succeed(retryAt);
  }),
);
expectType<
  Same<
    Exclude<Effect.Success<typeof proposed>, Tx.Handle>,
    "not an owner" | DateTime.Utc | undefined
  >
>();
expectType<
  Same<
    Extract<Effect.Error<typeof proposed>, { readonly _tag: "SafeError" | "SafeQueueError" }>,
    Safe.Error | SafeQueue.Error
  >
>();

// --- a program with several of these failures: each by its own word, a node's among them ---
export const program = Effect.gen(function* () {
  const friend = yield* Ens.address("vitalik.eth");
  const receipt = yield* Tx.send(call);
  const status = yield* Tx.wait(receipt.transactionHash);
  const handle = yield* Safe.propose(signed);
  return { friend, handle, status };
}).pipe(
  Effect.catchReason("EnsError", "InvalidName", () => Effect.succeed("no name" as const)),
  Effect.catchReason("SignerError", "RequestPending", () => Effect.succeed("open it" as const)),
  Effect.catchReason("TxUnsupported", "Atomic", () => Effect.succeed("one by one" as const)),
  Effect.catchReason("TxLost", "Unanswered", () => Effect.succeed("look" as const)),
  Effect.catchReason("SafeError", "NotEnough", () => Effect.succeed("wait" as const)),
  Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) => Effect.succeed(data)),
  Effect.catchReason("TransportError", "HttpStatus", ({ status }) => Effect.succeed(status)),
);
expectType<
  Same<
    Extract<Effect.Success<typeof program>, string>,
    "no name" | "open it" | "one by one" | "look" | "wait" | `0x${string}`
  >
>();
expectType<Same<Extract<Effect.Error<typeof program>, { _tag: "RpcError" }>, RpcError.RpcError>>();

// --- a signature that does not say which account signed, and the bytes of an item ---
export const signerOf = (digest: Hash.Hash, signature: Hex.Hex) =>
  Signature.recover(digest, signature).pipe(
    Effect.catchReason("SignatureError", "MissingParity", () => Effect.succeed(undefined)),
  );
expectType<Same<Effect.Error<ReturnType<typeof signerOf>>, Signature.Error>>();
export const item = Rlp.decode("0xc0").pipe(
  Effect.catchReason("RlpError", "TooDeep", () => Effect.succeed("deep" as const)),
);
// @ts-expect-error a word that no reason has
Rlp.decode("0xc0").pipe(Effect.catchReason("RlpError", "Cut", () => Effect.succeed(0)));

// --- in a function that takes any errors: the effect first, or several reasons at once ---
export const anyErrors = <A, E, R>(work: Effect.Effect<A, E | Signer.Error, R>) => ({
  first: Effect.catchReason(work, "SignerError", "FeeTooLow", () => Effect.succeed("later")),
  several: work.pipe(
    Effect.catchReasons("SignerError", { FeeTooLow: () => Effect.succeed("later") }),
  ),
  // @ts-expect-error one reason in a pipe. If this compiles one day, the page on errors changes
  piped: work.pipe(Effect.catchReason("SignerError", "FeeTooLow", () => Effect.succeed("later"))),
});

// --- told apart without a program: a `switch` on the tag of the reason ---
export const why = ({ reason }: Tx.Lost): string => {
  switch (reason._tag) {
    case "Unanswered":
      return "nobody said";
    case "UnknownBatch":
      return "not this wallet";
    case "TimedOut":
      return "it may still be mined";
    case "Unreadable":
      return `stored as ${reason.begins}`;
    case "UnknownTransaction":
      return reason.nonce === undefined ? "forgotten" : `forgotten, at ${reason.nonce}`;
    case "NonceTaken":
      return `taken by ${reason.replacedBy ?? "nobody knows what"}`;
  }
};

// --- made by who writes a signer of their own ---
export const refused = new Tx.Unsupported({ reason: { _tag: "Signing" }, message: "No key" });
// @ts-expect-error a reason is a tagged object, and no word
new Tx.Unsupported({ reason: "Signing", message: "No key" });
// @ts-expect-error one that carries something says it
const missing: Signer.Error["reason"] = { _tag: "MissingNonce" };
// @ts-expect-error and no other has it
const other: Signer.Error["reason"] = { _tag: "Unknown", nonce: 1 };
export const skipped = new Delegation.Skipped({ reason: { _tag: "Nonce" }, message: "At 1" });
void [missing, other];
