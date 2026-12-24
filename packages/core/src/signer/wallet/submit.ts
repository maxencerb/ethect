/**
 * Signing and sending.
 *
 * ```text
 * one call, no capabilities      eth_sendTransaction({ from, to, data, value, …the fields set })
 *                                → the hash of the transaction
 * several calls, or capabilities wallet_sendCalls({ version: "2.0.0", id, from, chainId,
 *                                                   atomicRequired: true, calls, capabilities })
 *                                → a handle: only the wallet knows its id
 *
 * one call of a contract account eth_getCode(from), asked of the node: `account.ts`
 *                                wallet_getCapabilities, unless it is known
 *   atomic "supported"           wallet_sendCalls, as several calls
 *   anything else                eth_sendTransaction
 * ```
 *
 * A contract account has no transaction of its own, so the hash its wallet answers may be no
 * transaction's: a Safe gives the hash its owners sign. Its handle says when there is one. The
 * wallet of a key is asked nothing more, whether or not its account is upgraded (EIP-7702).
 *
 * What a wallet refuses a batch with, beyond the rows of `failures.ts`:
 *
 * | The wallet answers                                   | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | `wallet_sendCalls` not found, 4200, 5710, 5740, 5760 | `TxUnsupported` `"atomic"`          |
 * | 5700                                                 | `TxUnsupported` `"capability"`      |
 * | 5750                                                 | `TxUnsupported` `"upgradeRejected"` |
 * | -32602, for a call without `to`                      | `TxUnsupported` `"creation"`        |
 * | 5720, a duplicate id                                 | none: the handle of that id         |
 *
 * And 4200, a wallet saying it cannot, where what was asked tells what it may be:
 *
 * | 4200 to                                              | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | a call without `to`, alone                           | `TxUnsupported` `"creation"`        |
 * | the same in a batch, and the wallet takes batches    | `TxUnsupported` `"creation"`        |
 * | `eth_sendTransaction` with transaction fields set    | `TxUnsupported` `"signing"`         |
 *
 * Whether it takes batches is what `wallet_getCapabilities` says. A wallet that does not say so
 * may have no `wallet_sendCalls` at all, and create contracts: that stays `"atomic"`.
 *
 * Transaction fields have no place in a batch, which is said before the wallet is asked. It is
 * `"atomic"` when each call may go alone with them. It is `"signing"` when a call is a batch alone
 * too: one of a contract account, or one that asks for a capability.
 */
import { Effect, Predicate, Random } from "effect";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Method from "../../rpc/Method.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Transport } from "../../transport/service.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import type { Sender } from "../service.ts";
import type { IsContract } from "./account.ts";
import type { Chain } from "./chain.ts";
import { type Code, failure, refusedToSend } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Request from "./request.ts";

type Submit = Sender["Service"]["submit"];
type CapabilitiesOf = Sender["Service"]["capabilities"];
type Submission = Parameters<Submit>[0];
type Failure = SignerRejected | TxUnsupported | SignerError;

/** The kind of the handles a wallet gives: an EIP-5792 batch id. */
export const KIND = "eip5792";

const explained = {
  atomic: "The wallet does not take these calls as one batch (EIP-5792)",
  capability: "The wallet lacks a capability that was asked for, and not as optional",
  upgradeRejected: "The user refused the upgrade of the account that a batch needs",
  creation: "The wallet deploys nothing in a batch (EIP-5792): deploy through a factory contract",
} as const;

/** The rows an error code decides. A wallet that has no `wallet_sendCalls` is the one `unserved` tells. */
const rows: Partial<Record<Code, keyof typeof explained>> = {
  UnsupportedChainId: "atomic",
  BundleTooLarge: "atomic",
  AtomicityNotSupported: "atomic",
  UnsupportedNonOptionalCapability: "capability",
  AtomicReadyWalletRejectedUpgrade: "upgradeRejected",
};

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  new TxUnsupported({ reason, message });

/** The wallet said it cannot, and not why: its own words, then what it may be. */
const perhaps = (error: Method.Error, why: string) =>
  `${error.message.replace(/[.\s]*$/, "")}. ${why}`;

const noCreation = (error: Method.Error) =>
  unsupported(
    "creation",
    perhaps(error, "The wallet may create no contract: deploy through a factory contract"),
  );

/** Whether a call creates a contract. */
const creates = ({ to }: Submission["calls"][number]) => to === undefined;

/** Whether a wallet says it cannot do what was asked, and one of the calls creates a contract. */
const createsNone = (error: Method.Error, { calls }: Submission) =>
  error._tag === "RpcError" && error.reason._tag === "UnsupportedMethod" && calls.some(creates);

const ONE = "send the transaction";
const AS_ONE = "send the calls as one";

/** What a wallet refused a batch with. `deploys`: one of its calls creates a contract. */
const refused =
  (deploys: boolean) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(AS_ONE, error);
    if (known !== undefined) return known;
    const code = error._tag === "RpcError" ? error.reason._tag : undefined;
    const row = deploys && code === "InvalidParams" ? "creation" : code && rows[code];
    const reason = unserved(error) ? "atomic" : row;
    return reason === undefined
      ? failure(AS_ONE)(error)
      : unsupported(reason, `${explained[reason]}: ${error.message}`);
  };

/** An id for a batch: 32 random bytes in hex, as the hash a wallet would give. */
const randomId = Effect.map(
  Effect.all(Array.from({ length: 32 }, () => Random.nextIntBetween(0, 255))),
  (bytes) => Hex.fromBytes(Uint8Array.from(bytes)),
);

/** The transaction fields of each call. A list has one set per call. */
const fieldsOf = ({ calls, fields }: Submission): ReadonlyArray<Tx.Fields | undefined> =>
  calls.map((_, index) => (Array.isArray(fields) ? fields[index] : fields));

/** What a wallet refused a transaction with. */
const refusedAlone =
  (request: Submission) =>
  (error: Method.Error): Failure => {
    const known = refusedToSend(ONE, error);
    if (known !== undefined) return known;
    if (createsNone(error, request)) return noCreation(error);
    const fields = Object.keys(set(fieldsOf(request)[0])).join(", ");
    return fields !== "" && error._tag === "RpcError" && error.reason._tag === "UnsupportedMethod"
      ? unsupported(
          "signing",
          perhaps(
            error,
            `The wallet may decide the fields of a transaction itself, and ${fields} is set`,
          ),
        )
      : failure(ONE)(error);
  };

/** Whether nothing is asked that only a batch can carry: no capability, and one call. */
const isPlain = ({ calls, capabilities = {} }: Submission) =>
  calls.length === 1 && Object.keys(capabilities).length === 0;

export const make = (
  wallet: Link,
  chain: Chain,
  isContract: IsContract,
  capabilitiesOf: CapabilitiesOf,
): Submit => {
  /** Whether the wallet runs calls as one. One that cannot say is taken not to. */
  const atomicOf = ({ chainId, from }: Submission) =>
    capabilitiesOf(from, chainId).pipe(
      Effect.map(({ atomic }) => atomic),
      // what is wrong with the wallet is said by what it is asked for next
      Effect.orElseSucceed(() => "unsupported" as const),
    );

  /** One call as a transaction of its own: its hash. */
  const one = (request: Submission): Effect.Effect<Tx.Transactions, Failure> => {
    const { calls, chainId, from } = request;
    const transaction = Request.transaction(from, calls[0]!, fieldsOf(request)[0]);
    return chain
      .on(
        chainId,
        wallet(Wallet.sendTransaction(transaction)).pipe(Effect.mapError(refusedAlone(request))),
      )
      .pipe(Effect.map((hash) => ({ _tag: "Transactions", hashes: [hash], from, chainId })));
  };

  /** The calls as one batch: a handle. Nothing is asked of a wallet that could not take them. */
  const batch = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Handle, Failure, Transport> {
    const { calls, capabilities = {}, chainId, from } = request;
    if (calls.length > 1 && !request.atomic) {
      return yield* unsupported(
        "atomic",
        "A wallet takes several calls only as one: submit each call on its own instead",
      );
    }
    const stray = fieldsOf(request).flatMap((fields) => Object.keys(set(fields)))[0];
    if (stray !== undefined) {
      const asks = Object.keys(capabilities).length > 0;
      if (!asks && (yield* isSmart(request))) {
        return yield* unsupported(
          "signing",
          `The account is a contract, whose wallet decides the fields of the transaction that runs a call: ${stray} is set, and has no place`,
        );
      }
      return yield* unsupported(
        asks ? "signing" : "atomic",
        `A batch (EIP-5792) has no place for transaction fields, and ${stray} is set: the wallet decides them`,
      );
    }
    const id = request.id ?? (yield* randomId);
    const sent = wallet(
      Wallet.sendCalls({
        version: "2.0.0",
        id,
        from,
        chainId,
        atomicRequired: true,
        calls: calls.map(Request.call),
        ...(request.capabilities === undefined ? {} : { capabilities }),
      }),
    ).pipe(
      Effect.map((answer) => answer.id),
      // the wallet has this batch already: asked again, it is the same one
      Effect.catchReason("RpcError", "DuplicateId", () => Effect.succeed(id)),
      Effect.catch((error) =>
        // it takes batches, so what it cannot do is in this one
        createsNone(error, request)
          ? Effect.flatMap(atomicOf(request), (atomic) =>
              Effect.fail(atomic === "unsupported" ? refused(true)(error) : noCreation(error)),
            )
          : Effect.fail(refused(calls.some(creates))(error)),
      ),
    );
    return { _tag: "Handle", kind: KIND, id: yield* chain.on(chainId, sent), from, chainId };
  });

  /** Whether the account is a contract, whose wallet takes each of its calls as a batch. */
  const isSmart = Effect.fnUntraced(function* (request: Submission) {
    return (
      (yield* isContract(request.from, request.chainId)) &&
      (yield* atomicOf(request)) === "supported"
    );
  });

  /**
   * One call: a transaction, or a batch of one for a contract account whose wallet runs calls as
   * one. That wallet then says what became of it.
   */
  const single = Effect.fnUntraced(function* (
    request: Submission,
  ): Effect.fn.Return<Tx.Pending, Failure, Transport> {
    return (yield* isSmart(request)) ? yield* batch(request) : yield* one(request);
  });

  return (request) => {
    const refused = fieldsOf(request).map(Request.refused).find(Predicate.isNotUndefined);
    if (refused !== undefined) return Effect.fail(refused);
    return isPlain(request) ? single(request) : batch(request);
  };
};
