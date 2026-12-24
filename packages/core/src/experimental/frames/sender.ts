/**
 * The `Sender` of an account whose transactions are frame transactions.
 *
 * ```text
 * submit   refused before anything is asked: a deployment, more calls than one transaction
 *          takes, a capability, a field a frame transaction has no place for
 *          the transaction before it, of this signer, is waited for: an account has one waiting
 *          [expiry, verify, the calls]                                        prepare.ts
 *          the proofs, then eth_sendRawTransaction
 *                             → a handle: { kind: "eip8141", id: the hash }
 * status   its receipt        → included, or reverted with the call that failed, and its data
 *          in no block        → pending while the node has it
 *                             → dropped once its nonce is taken, or its time is over
 * ```
 */
import { DateTime, Effect, Semaphore, Stream } from "effect";
import type * as Call from "../../call/Call.ts";
import * as RpcError from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { required } from "../../internal/capability.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import { beyond, set } from "../../internal/fields.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import { SignerError } from "../../signer/errors.ts";
import { Reverted } from "../../signer/Estimate.ts";
import { deliver } from "../../signer/local/deliver.ts";
import { onChain } from "../../signer/local/onChain.ts";
import { failed, holds } from "../../signer/local/signs.ts";
import type { Capabilities, Sender } from "../../signer/service.ts";
import { type Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import { first, ticks } from "../../tx/wait/ticks.ts";
import * as Frame from "../Frame.ts";
import type { Account, Options } from "../FrameSigner.ts";
import type { FrameTxInvalid } from "./errors.ts";
import { hashes } from "./hash.ts";
import * as Known from "./known.ts";
import { prepared } from "./prepare.ts";
import { MAX_FRAMES } from "./protocol.ts";
import { signed } from "./sign.ts";
import { reason } from "./simulate.ts";
import { encode } from "./wire.ts";

const KIND = "eip8141";

/** Every call in one transaction, all or nothing, and nobody is asked. */
const capabilities: Capabilities = { atomic: "supported", unattended: true, all: {} };

/** The transaction fields a frame transaction has a place for. */
const placed: ReadonlyArray<string> = [
  "nonce",
  "gas",
  "maxFeePerGas",
  "maxPriorityFeePerGas",
] satisfies ReadonlyArray<keyof Tx.Fields>;

const unsupported = (reason: TxUnsupported["reason"], message: string) =>
  Effect.fail(new TxUnsupported({ reason, message }));

/** What the rules of the text refuse, which one call fewer may change: `Tx.send` tries that. */
const unsendable = (error: FrameTxInvalid) => unsupported("signing", error.message);

const unknown = (message: string) => failed("Unknown", message);

/** What the node could not say, as the failure of the signer that asked. */
const unreadable = (error: FrameTxInvalid | Error) =>
  new SignerError({
    reason: "Unknown",
    message: error.message,
    ...(error._tag === "RpcError" && { cause: error }),
  });

/** What a signer remembers of a transaction it sent: what says it will be in no block. */
interface Sent {
  readonly nonce: bigint;
  /** The last second it may be in a block. */
  readonly until: bigint | undefined;
}

/** The transactions of a signer on one transport. */
interface Lane {
  /** Held from the nonce to the answer of the node. */
  readonly lock: Semaphore.Semaphore;
  readonly sent: Map<Hash.Hash, Sent>;
  /** The latest, which the next one waits for. */
  last: { readonly hash: Hash.Hash; readonly chainId: number } | undefined;
}

export const sender = (account: Account, { expiresIn }: Options = {}): Sender["Service"] => {
  const { address, proofs } = account;
  const held = holds(address);

  const lanes = new WeakMap<Transport["Service"], Lane>();
  const lane = Transport.useSync((transport) => {
    const known = lanes.get(transport);
    if (known !== undefined) return known;
    const made: Lane = { lock: Semaphore.makeUnsafe(1), sent: new Map(), last: undefined };
    lanes.set(transport, made);
    return made;
  });

  /** The frames of the calls, after those that come before them. */
  const framed = Effect.fnUntraced(function* (
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
    atomic: boolean,
  ) {
    const last = calls.length - 1;
    const deadline =
      expiresIn === undefined
        ? []
        : [Frame.expiry(DateTime.addDuration(yield* DateTime.now, expiresIn))];
    const before = [...deadline, Frame.verify(account.verify)];
    const frames = calls.map(({ to, data, value }, index): Frame.Draft => {
      const gas = fields[index]?.gas;
      return {
        mode: "sender",
        target: to,
        approves: "nothing",
        atomic: atomic && index < last,
        value,
        data,
        // one number was given, and there are two budgets
        ...(gas !== undefined && { gas: { execution: gas, state: gas } }),
      };
    });
    return { before, frames };
  });

  /** What these calls make impossible, before anything is asked or signed. */
  const refused = (
    calls: ReadonlyArray<Call.Encoded>,
    fields: ReadonlyArray<Tx.Fields>,
  ): Effect.Effect<void, TxUnsupported> => {
    if (calls.some(({ to }) => to === undefined)) {
      return unsupported(
        "creation",
        "A frame transaction calls contracts, and creates none: deploy through a factory, such as the deterministic deployer",
      );
    }
    const room = MAX_FRAMES - proofs.length - (expiresIn === undefined ? 1 : 2);
    if (calls.length > room) {
      return unsupported(
        "atomic",
        `A frame transaction of this account takes ${room} calls, and these are ${calls.length}`,
      );
    }
    const stray = fields
      .flatMap((each) => {
        const type = beyond(each);
        const kind = type === undefined ? [] : [`what makes a transaction of type ${type}`];
        return [...kind, ...Object.keys(set(each)).filter((key) => !placed.includes(key))];
      })
      .at(0);
    return stray === undefined
      ? Effect.void
      : unsupported("signing", `A frame transaction has no place for ${stray}`);
  };

  /** The transaction of the calls, signed: its bytes, and its hash. */
  const made = Effect.fnUntraced(
    function* (
      calls: ReadonlyArray<Call.Encoded>,
      fields: ReadonlyArray<Tx.Fields>,
      atomic: boolean,
    ) {
      const { before, frames } = yield* framed(calls, fields, atomic);
      // one transaction has one nonce and one price: those of the first call that sets one
      const said = <K extends keyof Tx.Fields>(key: K): Tx.Fields[K] =>
        fields.find((each) => each[key] !== undefined)?.[key];
      const nonce = said("nonce");
      const transaction = yield* prepared({
        sender: address,
        proofs,
        frames: [...before, ...frames],
        nonce: nonce === undefined ? undefined : BigInt(nonce),
        maxFeePerGas: said("maxFeePerGas"),
        maxPriorityFeePerGas: said("maxPriorityFeePerGas"),
      }).pipe(
        // a call is counted among the calls, and not among the frames
        Effect.catchTag("EstimateReverted", (found) =>
          Effect.fail(new Reverted({ call: (found.call ?? 0) - before.length, data: found.data })),
        ),
      );
      const bytes = encode(yield* signed(transaction));
      const { 32: hash } = yield* Effect.fromResult(hashes(transaction));
      const until = expiresIn === undefined ? undefined : BigInt(before[0]!.data);
      return { raw: Hex.fromBytes(bytes), hash, nonce: transaction.nonce, until };
    },
    (effect) => Effect.catchTag(effect, "FrameTxInvalid", unsendable),
  );

  /** Whether what is not in a block will never be: its nonce is taken, or its time is over. */
  const over = ({ nonce, until }: Sent) =>
    Effect.gen(function* () {
      if (BigInt(yield* ask(getTransactionCount(address, "latest"))) > nonce) return true;
      if (until === undefined) return false;
      const block = yield* ask(getBlockByNumber("latest", false));
      return block !== null && block.timestamp > until;
    });

  /** Where a transaction stands. `undefined`: the node does not know it, and neither does this signer. */
  const standing: (
    hash: Hash.Hash,
    sent: Sent | undefined,
  ) => Effect.Effect<Tx.Handle.Status | undefined, FrameTxInvalid | Error, Transport> =
    Effect.fnUntraced(function* (hash, sent) {
      const found = yield* Known.mined(hash);
      if (found === null) {
        if ((yield* Known.transaction(hash)) !== null) return { _tag: "pending" };
        if (sent === undefined) return undefined;
        if (!(yield* over(sent))) return { _tag: "pending" };
        // its own block may have come in between: it is what took the nonce then
        return (yield* Known.transaction(hash)) === null
          ? { _tag: "dropped" }
          : { _tag: "pending" };
      }
      const { transaction, receipt } = found;
      if (receipt.status !== "reverted") return { _tag: "included", hashes: [hash] };
      const at = receipt.frames.findIndex(({ outcome }) => outcome === "failed");
      if (at === -1) return { _tag: "reverted", hashes: [hash] };
      const data = yield* reason(
        address,
        transaction.frames.slice(0, at + 1),
        receipt.blockNumber - 1n,
      );
      return {
        _tag: "reverted",
        hashes: [hash],
        call: transaction.frames.slice(0, at).filter(({ mode }) => mode === "sender").length,
        ...(data !== undefined && { data }),
      };
    });

  /** Returns once the latest transaction of the signer is in a block, or will never be. */
  const previous = ({ last, sent }: Lane, chainId: number) => {
    if (last === undefined || last.chainId !== chainId) return Effect.void;
    const settled = standing(last.hash, sent.get(last.hash)).pipe(
      Effect.map((status) => status?._tag !== "pending"),
      Effect.catchTag("FrameTxInvalid", (error) => Effect.fail(unreadable(error))),
    );
    return Effect.flatMap(settled, (now) =>
      now
        ? Effect.void
        : first(
            ticks.pipe(
              Stream.mapEffect(() => settled),
              Stream.filter(Boolean),
            ),
          ),
    );
  };

  const fieldsOf = (
    calls: ReadonlyArray<Call.Encoded>,
    given: Tx.Fields | ReadonlyArray<Tx.Fields> | undefined,
  ) => calls.map((_, index): Tx.Fields => (Array.isArray(given) ? given[index] : given) ?? {});

  return {
    accounts: Effect.succeed([address]),
    capabilities: (asked) => Effect.as(held(asked), capabilities),
    submit: Effect.fnUntraced(function* ({ calls, atomic, from, chainId, ...request }) {
      yield* held(from);
      const fields = fieldsOf(calls, request.fields);
      yield* refused(calls, fields);
      const lacking = required(request.capabilities);
      if (lacking !== undefined) {
        return yield* unsupported(
          "capability",
          `A frame transaction signed here has no capability "${lacking}"`,
        );
      }
      yield* onChain(chainId);
      const mine = yield* lane;
      const hash = yield* Effect.gen(function* () {
        // a nonce that is set is the one of a transaction to replace: nothing to wait for
        if (!fields.some(({ nonce }) => nonce !== undefined)) yield* previous(mine, chainId);
        const { nonce, until, ...transaction } = yield* made(calls, fields, atomic);
        const hash = yield* deliver(transaction);
        mine.sent.set(hash, { nonce, until });
        mine.last = { hash, chainId };
        return hash;
      }).pipe(Semaphore.withPermit(mine.lock));
      return { _tag: "Handle", kind: KIND, id: hash, from, chainId };
    }),
    status: Effect.fnUntraced(function* ({ kind, id }) {
      const hash = id as Hash.Hash;
      if (kind !== KIND) {
        return yield* unknown(`This signer knows no handle of the kind "${kind}"`);
      }
      const { sent } = yield* lane;
      const status = yield* Effect.mapError(standing(hash, sent.get(hash)), unreadable);
      if (status === undefined) {
        return yield* unknown(`The node does not know the frame transaction ${id}`);
      }
      if (status._tag !== "pending" && status._tag !== "dropped") sent.delete(hash);
      return status;
    }),
    signTransaction: Effect.fnUntraced(function* (asked, call, fields) {
      yield* held(asked);
      yield* refused([call], [fields]);
      const chainId = yield* transportChainId;
      const { raw, hash, nonce } = yield* made([call], [fields], true).pipe(
        // as a node answers when it is asked for the gas of a call that reverts
        Effect.catchTag("EstimateReverted", ({ data }) =>
          Effect.fail(RpcError.fromWire({ code: 3, message: "execution reverted", data })),
        ),
      );
      return { raw, hash, nonce: Number(nonce), from: address, chainId };
    }),
  };
};
