/**
 * Signing and sending.
 *
 * ```text
 * one call, no capabilities      eth_sendTransaction({ from, to, data, value, …the fields set })
 *                                → the hash of the transaction
 * several calls, or capabilities wallet_sendCalls({ version: "2.0.0", id, from, chainId,
 *                                                   atomicRequired: true, calls, capabilities })
 *                                → a handle: only the wallet knows its id
 * ```
 *
 * What a wallet refuses a batch with, beyond the rows of `failures.ts`:
 *
 * | The wallet answers                                   | Failure                             |
 * | ---------------------------------------------------- | ----------------------------------- |
 * | `wallet_sendCalls` not found, 4200, 5710, 5740, 5760 | `TxUnsupported` `"atomic"`          |
 * | 5700                                                 | `TxUnsupported` `"capability"`      |
 * | 5750                                                 | `TxUnsupported` `"upgradeRejected"` |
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
 */
import { Effect, Random } from "effect";
import { set } from "../../internal/fields.ts";
import { unserved } from "../../internal/unserved.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Method from "../../rpc/Method.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerRejected, SignerError } from "../errors.ts";
import type { Sender } from "../service.ts";
import type { Chain } from "./chain.ts";
import { type Code, refusal } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Request from "./request.ts";

type Submit = Sender["Service"]["submit"];
type Submission = Parameters<Submit>[0];
type Failure = SignerRejected | TxUnsupported | SignerError;

/** The kind of the handles a wallet gives: an EIP-5792 batch id. */
export const KIND = "eip5792";

const explained = {
  atomic: "The wallet does not take these calls as one batch (EIP-5792)",
  capability: "The wallet lacks a capability that was asked for, and not as optional",
  upgradeRejected: "The user refused the upgrade of the account that a batch needs",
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

/** Whether a wallet says it cannot do what was asked, and one of the calls creates a contract. */
const createsNone = (error: Method.Error, { calls }: Submission) =>
  error._tag === "RpcError" &&
  error.reason._tag === "UnsupportedMethod" &&
  calls.some((call) => call.to === undefined);

/** What a wallet refused a batch with. */
const refused = (error: Method.Error): Failure => {
  const row = error._tag === "RpcError" ? rows[error.reason._tag] : undefined;
  const reason = unserved(error) ? "atomic" : row;
  return reason === undefined
    ? refusal("send the calls as one")(error)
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
      : refusal("send the transaction")(error);
  };

/** Whether nothing is asked that only a batch can carry: no capability, and one call. */
const isPlain = ({ calls, capabilities = {} }: Submission) =>
  calls.length === 1 && Object.keys(capabilities).length === 0;

export const make = (
  wallet: Link,
  chain: Chain,
  capabilities: Sender["Service"]["capabilities"],
): Submit => {
  /** Whether the wallet is known to take batches: 4200 is then about what is in this one. */
  const batches = ({ chainId, from }: Submission) =>
    capabilities(from, chainId).pipe(
      Effect.map(({ atomic }) => atomic !== "unsupported"),
      Effect.orElseSucceed(() => false),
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
  ): Effect.fn.Return<Tx.Handle, Failure> {
    const { calls, capabilities, chainId, from } = request;
    if (calls.length > 1 && !request.atomic) {
      return yield* unsupported(
        "atomic",
        "A wallet takes several calls only as one: submit each call on its own instead",
      );
    }
    const stray = fieldsOf(request).flatMap((fields) => Object.keys(set(fields)))[0];
    if (stray !== undefined) {
      return yield* unsupported(
        "atomic",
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
        ...(capabilities === undefined ? {} : { capabilities }),
      }),
    ).pipe(
      Effect.map((answer) => answer.id),
      // the wallet has this batch already: asked again, it is the same one
      Effect.catchReason("RpcError", "DuplicateId", () => Effect.succeed(id)),
      Effect.catch((error) =>
        createsNone(error, request)
          ? Effect.flatMap(batches(request), (known) =>
              Effect.fail(known ? noCreation(error) : refused(error)),
            )
          : Effect.fail(refused(error)),
      ),
    );
    return { _tag: "Handle", kind: KIND, id: yield* chain.on(chainId, sent), from, chainId };
  });

  return (request) => (isPlain(request) ? one(request) : batch(request));
};
