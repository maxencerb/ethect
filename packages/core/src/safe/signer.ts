/**
 * A Safe as the signer of a program. Its owner is the signer the layer is given.
 *
 * ```text
 * Tx.submit(calls)     one transaction of the Safe, whatever the number of calls
 *   its nonce            the one after the last that waits in the queue, or the one of `Tx.fields`
 *   one signature is enough, and it is the next one the Safe runs
 *     the nonce was given     the owner signs, then sends execTransaction: that very nonce or none
 *     it was not              the owner sends it. Sending it is its approval: nothing else is signed
 *     no account of the sender is an owner    it signs, and the first account of the sender pays
 *   otherwise            the owner signs, and the queue keeps it for the others
 *   the answer           a handle of kind "safe" either way                        handle.ts
 *
 * Tx.wait(handle)      the node says what became of it, whoever executed it        outcome.ts
 *   sent by the owner    the transaction it sent is followed like any other
 *
 * Signer.signMessage   the owner signs the message as the Safe, when one signature is enough
 * ```
 *
 * What is submitted is prepared, signed and proposed one at a time: two transactions at once would
 * take the same nonce, and one of them would never run.
 */
import { Context, Effect, type Layer, Option, Result, Semaphore } from "effect";
import * as Call from "../call/Call.ts";
import * as Message from "../crypto/Message.ts";
import * as TypedData from "../crypto/TypedData.ts";
import { required } from "../internal/capability.ts";
import { chainId as transportChainId } from "../internal/chainId.ts";
import { set } from "../internal/fields.ts";
import type { SafeError, SafeQueueError } from "../internal/safeError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { SignerError, type SignerRejected } from "../signer/errors.ts";
import { sender as senderOf } from "../signer/local/sender.ts";
import { type Both, both, Sender, Signer } from "../signer/service.ts";
import * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import { type Reads, standing } from "./account.ts";
import { send } from "./execute.ts";
import { handleOf, submitted } from "./handle.ts";
import { messageBytesOf, messageTypedData } from "./hash.ts";
import { outcome } from "./outcome.ts";
import { after, propose } from "./propose.ts";
import type * as Safe from "./Safe.ts";
import { SafeQueue } from "./queue/service.ts";
import { ownerAmong, signedAs, signedBy } from "./sign.ts";
import { pack } from "./signatures.ts";
import { make } from "./transaction.ts";

type Failure = SafeError | SafeQueueError | TransportUnknownChain;

/** What a Safe or its queue refused, as the signer of a program says it. */
const asSigner = (error: Failure): SignerError =>
  new SignerError({
    reason:
      error._tag === "TransportUnknownChain"
        ? "ChainMismatch"
        : error.reason === "NotAnOwner"
          ? "Unauthorized"
          : "Unknown",
    message: error.message,
  });

const ofSafe = <A, E, R>(effect: Effect.Effect<A, E | Failure, R>) =>
  Effect.catchTags(effect as Effect.Effect<A, Failure, R>, {
    SafeError: (error) => Effect.fail(asSigner(error)),
    SafeQueueError: (error) => Effect.fail(asSigner(error)),
    TransportUnknownChain: (error) => Effect.fail(asSigner(error)),
  }) as Effect.Effect<A, Exclude<E, Failure> | SignerError, R>;

/** The same, where a node that does not answer is a failure of the signer too. */
const ofSigner = <A, E, R>(effect: Effect.Effect<A, E | Failure | Transport.Error, R>) =>
  Effect.catchTags(ofSafe(effect) as Effect.Effect<A, SignerError | Transport.Error, R>, {
    RpcError: ({ message }) => Effect.fail(new SignerError({ reason: "Unknown", message })),
    TransportError: ({ message }) => Effect.fail(new SignerError({ reason: "Unknown", message })),
  }) as Effect.Effect<A, Exclude<E, Failure | Transport.Error> | SignerError, R>;

/**
 * The nonce among the fields a program set. Any other field is refused with `"signing"`: a Safe
 * takes it for one call no more than for several. Calls of different nonces are refused with
 * `"atomic"`: they are one transaction here, and each may be one of its own.
 */
const nonceIn = (
  fields: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
): Effect.Effect<number | undefined, TxUnsupported> => {
  const each = (Array.isArray(fields) ? fields : [fields]).map((one) => set(one as Tx.Fields));
  const other = each.flatMap(Object.keys).find((key) => key !== "nonce");
  if (other !== undefined) {
    return Effect.fail(
      new TxUnsupported({
        reason: "signing",
        message: `A transaction of a Safe has no place for the field ${other}: its calls are run later, by whoever executes it. The nonce is the one field it takes`,
      }),
    );
  }
  const [nonce, ...others] = new Set(each.map((one) => one.nonce));
  return others.length === 0
    ? Effect.succeed(nonce)
    : Effect.fail(
        new TxUnsupported({
          reason: "atomic",
          message:
            "The calls are one transaction of a Safe, which has one nonce: give the same to each call, or submit each on its own",
        }),
      );
};

/** The two services of a Safe. With no sender, its owner signs and executes nothing. */
const build = Effect.fnUntraced(function* (
  safe: Address.Address,
  { owner }: Safe.SignerOptions,
  sender: Sender["Service"] | undefined,
): Effect.fn.Return<Both, never, Signer | SafeQueue | Call.Reader | Transport.Transport> {
  const signer = yield* Signer;
  const queue = yield* SafeQueue;
  const reader = yield* Call.Reader;
  const transport = yield* Transport.Transport;
  const turn = yield* Semaphore.make(1);
  /** What reads a Safe and its queue, on the transport of whoever asks. */
  const around = Context.add(Context.make(Call.Reader, reader), SafeQueue, queue);

  const isItself = (account: Address.Address): Effect.Effect<void, SignerError> =>
    account === safe
      ? Effect.void
      : Effect.fail(
          new SignerError({
            reason: "Unauthorized",
            message: `This signer is the Safe ${safe}, and holds no account ${account}`,
          }),
        );

  // --- what is sent ----------------------------------------------------------------

  const submit = Effect.fnUntraced(function* ({
    calls,
    capabilities,
    chainId,
    fields,
    from,
  }: Parameters<Sender["Service"]["submit"]>[0]) {
    yield* isItself(from);
    const asked = required(capabilities);
    if (asked !== undefined) {
      return yield* new TxUnsupported({
        reason: "capability",
        message: `The Safe ${safe} does not have the capability ${asked}`,
      });
    }
    const given = yield* nonceIn(fields);
    const actual = yield* transportChainId;
    if (actual !== chainId) {
      return yield* new SignerError({
        reason: "ChainMismatch",
        message: `The calls are for chain ${chainId}, and the transport in context is on chain ${actual}`,
      });
    }
    const now = yield* standing(safe);
    const nonce = given ?? (yield* unlessGiven(after(safe, now)));
    const transaction = yield* Effect.mapError(
      make(safe, calls, { standing: now, nonce }),
      (error) =>
        // each call on its own needs no contract to run them all
        error._tag === "SafeError" && error.reason === "NoMultiSend"
          ? new TxUnsupported({ reason: "atomic", message: error.message })
          : error,
    );
    if (sender === undefined || now.threshold > 1 || nonce !== now.nonce) {
      return yield* propose(yield* signedAs(signer, transaction, now, owner));
    }
    const payer = (yield* sender.accounts).find(
      (account) => now.owners.includes(account) && (owner === undefined || account === owner),
    );
    const pays = payer ?? (yield* senderOf(sender, undefined));
    if (given === undefined && payer !== undefined) {
      const approval = yield* Effect.fromResult(pack([{ owner: payer, approved: true }]));
      return handleOf(transaction, yield* send(sender, transaction, approval, pays));
    }
    const { confirmations } = yield* signedAs(signer, transaction, now, owner);
    const signatures = yield* Effect.fromResult(pack(confirmations));
    const sent = yield* send(sender, transaction, signatures, pays);
    return handleOf(transaction, sent, confirmations[0]?.owner);
  });

  /** Where a handle of this signer stands. */
  const status = Effect.fnUntraced(function* (
    handle: Tx.Handle,
  ): Effect.fn.Return<Tx.Handle.Status, Failure | SignerError | Transport.Error, Reads> {
    const read = submitted(handle);
    if (Option.isNone(read) || read.value.safe !== safe) {
      return yield* new SignerError({
        reason: "UnknownBatch",
        message: `This handle was not given by the signer of the Safe ${safe}`,
      });
    }
    const { execution } = read.value;
    // a transaction of the owner: whoever waits follows it on the node, as any other
    if (execution?._tag === "Transactions") return { _tag: "included", hashes: execution.hashes };
    const found = yield* outcome(read.value);
    switch (found._tag) {
      case "Executed":
        return { _tag: "included", hashes: [found.hash] };
      case "Failed":
        return { _tag: "reverted", hashes: [found.hash] };
      case "Replaced":
        return { _tag: "dropped" };
      case "Open":
        return execution === undefined || sender === undefined
          ? { _tag: "pending" }
          : yield* sender.status(execution);
    }
  });

  // --- what is signed ----------------------------------------------------------------

  /** The signature of the Safe for a digest: that of its one owner who has to sign. */
  const signed = (
    account: Address.Address,
    digest: Result.Result<Hash.Hash, { readonly message: string }>,
  ): Effect.Effect<Hex.Hex, SignerRejected | SignerError> =>
    Effect.gen(function* () {
      yield* isItself(account);
      const hash = yield* Effect.mapError(
        Effect.fromResult(digest),
        ({ message }) => new SignerError({ reason: "Unknown", message }),
      );
      const now = yield* standing(safe);
      if (now.threshold > 1) {
        return yield* new SignerError({
          reason: "Unauthorized",
          message: `The Safe ${safe} signs with ${now.threshold} owners, and this signer is one: have each of them sign Safe.messageTypedData, and make one signature of theirs with Safe.pack`,
        });
      }
      const of = { safe, chainId: yield* transportChainId };
      const by = yield* ownerAmong(safe, now.owners, yield* signer.accounts, owner);
      const confirmation = yield* signedBy(signer, by, now.version, {
        data: messageTypedData({ ...of, digest: hash }),
        bytes: yield* Effect.fromResult(messageBytesOf(of, hash)),
      });
      return yield* Effect.fromResult(pack([confirmation]));
    }).pipe(
      ofSigner,
      // a message is of no chain that its caller names: the Safe is on that of this layer
      Effect.provide(Context.add(around, Transport.Transport, transport)),
    );

  return {
    signer: {
      accounts: Effect.succeed([safe]),
      signMessage: (account, message) => signed(account, Message.digest({ raw: message })),
      signTypedData: (account, data) => signed(account, TypedData.digest(data)),
    },
    sender: {
      accounts: Effect.succeed([safe]),
      capabilities: (account) =>
        Effect.as(isItself(account), { atomic: "supported", unattended: false, all: {} } as const),
      submit: (request) =>
        submit(request).pipe(
          Semaphore.withPermit(turn),
          Effect.catchTag("AbiError", ({ message }) =>
            Effect.fail(new SignerError({ reason: "Unknown", message })),
          ),
          ofSafe,
          Effect.provide(around),
        ),
      status: (handle) => Effect.provide(ofSigner(status(handle)), around),
      signTransaction: () =>
        Effect.fail(
          new TxUnsupported({
            reason: "signing",
            message:
              "A Safe signs no transaction of a node: Safe.sign gives the signature of an owner, for Safe.execute",
          }),
        ),
    },
  };
});

/** Says what to do when the queue cannot tell the next nonce. */
const unlessGiven = <A, E, R>(nonce: Effect.Effect<A, E | SafeQueueError, R>) =>
  Effect.mapError(nonce, (error) =>
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "SafeQueueError"
      ? new SignerError({
          reason: "Unknown",
          message: `${(error as SafeQueueError).message}. The next nonce of the Safe is read there: give one with Tx.fields({ nonce }) to go on without it`,
        })
      : (error as Exclude<E, SafeQueueError>),
  );

/** A Safe that its owner signs for, and executes for when that is enough. */
export const signer = (
  safe: Address.Address,
  options: Safe.SignerOptions = {},
): Layer.Layer<
  Signer | Sender,
  never,
  Signer | Sender | SafeQueue | Call.Reader | Transport.Transport
> => both(Effect.flatMap(Sender, (sender) => build(safe, options, sender)));

/** A Safe that its owner signs for, and executes nothing for. */
export const proposer = (
  safe: Address.Address,
  options: Safe.SignerOptions = {},
): Layer.Layer<Signer | Sender, never, Signer | SafeQueue | Call.Reader | Transport.Transport> =>
  both(build(safe, options, undefined));
