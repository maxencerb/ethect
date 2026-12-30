/**
 * Several calls as an app asks for them (EIP-5792), over whichever signer sends.
 *
 * ```text
 * wallet_sendCalls        the signer takes them as one          atomic
 *                         it does not, and the app requires it  5760, and nothing is sent
 *                         it does not, and the app does not     one transaction for each
 *                         some went out, and one was refused    the id: what is out is followed
 *                         → { id }, with the hashes when they are known (CAIP-345)
 *
 * The id is between the app and this wallet: the signer never sees it. It may be a wallet that knows
 * other apps, and an id that one of them took would be answered with the calls of that app.
 *
 * The batch is written down before it goes to the signer. One that may be out and that nobody can
 * follow is not sent again under its id, and its app hears that this is so.
 *
 * wallet_getCallsStatus   100   a transaction is not in a block yet, or what took its place is in
 *                               one that a reorg may undo
 *                         200   all of it succeeded
 *                         400   something else took its place, 10 blocks deep. A transaction that
 *                               the signer names is 15 seconds old too
 *                         500   all of it failed
 *                         600   some of it succeeded
 *                               A smart account shares its transaction with others, and that one is
 *                               a success when its calls reverted: the receipt has the logs of these
 *                               calls alone, and says how they ended
 * ```
 */
import { Effect } from "effect";
import { randomHexUnsafe } from "effect/crypto/SecureRandom";
import * as Address from "@ethect/core/Address";
import { Sender } from "@ethect/core/Signer";
import type * as Tx from "@ethect/core/Tx";
import * as Eth from "@ethect/core/rpc/Eth";
import type * as Receipt from "@ethect/core/rpc/Receipt";
import * as Namespaces from "../protocol/namespaces.ts";
import { quantity } from "../protocol/quantity.ts";
import { codes, internal, refusal } from "./codes.ts";
import { limitOf } from "./limit.ts";
import { refusing } from "./refusals.ts";
import { type Ask, type Batch, type Request, Wallet } from "./service.ts";
import { inTurn } from "./turns.ts";

type Calls = Extract<Ask, { readonly _tag: "Calls" }>;

/** A batch that was sent for this session, if there is one under this id. */
const batchOf = Effect.fnUntraced(function* ({ session }: Request, id: string) {
  const { batches } = yield* Wallet;
  return yield* Effect.mapError(batches.get(session, id), () =>
    internal("The wallet could not read what it kept of its batches"),
  );
});

/** What an app is told of calls that are out. */
const toldOf = ({ id, pending, whole }: Batch) => ({
  id,
  // An app that has the hashes may ask a node, and would take a part for the whole.
  ...(pending?._tag === "Transactions" && whole
    ? {
        capabilities: {
          caip345: {
            caip2: Namespaces.nameOf(pending.chainId),
            transactionHashes: pending.hashes,
          },
        },
      }
    : {}),
});

export const send = Effect.fnUntraced(function* (request: Request, ask: Calls) {
  const { batches } = yield* Wallet;
  const sender = yield* Sender;
  const { atomicRequired, calls, capabilities, from, id = `0x${randomHexUnsafe(32)}` } = ask;
  const { chainId, session } = request;
  const limit = yield* limitOf(from);
  const able = yield* Effect.catch(sender.capabilities(from, chainId), refusing);
  if ((yield* batchOf(request, id)) !== undefined) {
    return yield* refusal(codes.duplicateId, "The wallet has a batch of this id already");
  }
  const atomic = atomicRequired || calls.length === 1 || able.atomic !== "unsupported";
  const asked = { calls, atomic, from, chainId, capabilities };
  const sending = sender.submit(limit === undefined ? asked : { ...asked, limit }).pipe(
    Effect.map((pending): Batch => ({ id, chainId, atomic, whole: true, pending })),
    Effect.catchTag("TxPartial", ({ sent }) =>
      Effect.succeed<Batch>({ id, chainId, atomic: false, whole: false, pending: sent }),
    ),
    Effect.catch((error) => {
      // Nothing went out: the app may ask again under this id. Of what is lost, its status is
      // asked.
      const left =
        error._tag !== "TxLost"
          ? batches.remove(session, id)
          : error.pending === undefined
            ? Effect.void
            : batches.set(session, { id, chainId, atomic, whole: true, pending: error.pending });
      return Effect.andThen(left, refusing(error));
    }),
  );
  // Once they are out, what is out is kept, whoever stops waiting for it.
  return yield* inTurn(
    request,
    from,
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* batches.set(session, { id, chainId, atomic, whole: true });
        const batch = yield* restore(sending);
        yield* batches.set(session, batch);
        return toldOf(batch);
      }),
    ),
  );
});

/**
 * How deep what took the place of calls is before their app hears so, and for how many seconds: a
 * chain may have five blocks a second. The app then asks for them again, and a reorg that undoes
 * the other one would have both of them run.
 */
const SETTLED = { blocks: 10n, seconds: 15n };

/** The receipt that the node has of a transaction. Some answer with that of another one: it says nothing. */
const saidOf = (hash: Receipt.Receipt["transactionHash"]) =>
  Effect.map(Eth.getTransactionReceipt(hash), (receipt) =>
    receipt?.transactionHash === hash.toLowerCase() ? receipt : null,
  );

/** Whether the transaction that took the place of calls is there to stay. */
const isSettled = Effect.fnUntraced(function* (hash: Receipt.Receipt["transactionHash"]) {
  const [head, receipt] = yield* Effect.all([Eth.getBlockByNumber("latest", false), saidOf(hash)], {
    concurrency: "unbounded",
  });
  if (!head?.number || receipt === null) return false;
  if (head.number - receipt.blockNumber < SETTLED.blocks) return false;
  const block = yield* Eth.getBlockByNumber(receipt.blockNumber, false);
  // the receipt may be of a block that a reorg took away
  return block?.hash === receipt.blockHash && head.timestamp - block.timestamp >= SETTLED.seconds;
});

/**
 * The receipt of a transaction, once the chain has its block. Some nodes give it while the block is
 * being built, and that block may never be: the app would hear that it is paid.
 */
const receiptOf = Effect.fnUntraced(function* (hash: Receipt.Receipt["transactionHash"]) {
  const receipt = yield* saidOf(hash);
  if (receipt === null) return null;
  const block = yield* Eth.getBlockByNumber(receipt.blockNumber, false);
  return block?.hash === receipt.blockHash ? receipt : null;
});

/** The part of these calls in a transaction that they share with those of others. */
const ownIn = (
  receipt: Receipt.Receipt,
  { _tag, logs }: Extract<Tx.Handle.Status, { readonly _tag: "Included" | "Reverted" }>,
): Receipt.Receipt =>
  logs === undefined
    ? receipt
    : {
        ...receipt,
        logs: receipt.logs.slice(logs.from, logs.to),
        ...(_tag === "Reverted" && { status: "reverted" }),
      };

/** Where calls that are out stand, as the node has them. */
const standing = Effect.fnUntraced(function* (pending: Tx.Pending, whole: boolean) {
  const of = (hashes: Tx.Transactions["hashes"]) =>
    Effect.map(Effect.forEach(hashes, receiptOf, { concurrency: 10 }), (receipts) => {
      const mined = receipts.filter((receipt) => receipt !== null);
      if (mined.length < receipts.length) return { status: 100, receipts: [] };
      const good = mined.filter(({ status }) => status !== "reverted").length;
      const status = good === 0 ? 500 : good === mined.length && whole ? 200 : 600;
      return { status, receipts: mined };
    });
  if (pending._tag === "Transactions") return yield* of(pending.hashes);
  const { status } = yield* Sender;
  const now = yield* status(pending);
  switch (now._tag) {
    case "Included": {
      const { receipts, status } = yield* of(now.hashes);
      return {
        status: now.hashes.length === 0 ? 200 : status,
        receipts: receipts.map((receipt) => ownIn(receipt, now)),
      };
    }
    case "Reverted": {
      const { receipts } = yield* of(now.hashes);
      return { status: 500, receipts: receipts.map((receipt) => ownIn(receipt, now)) };
    }
    case "Dropped": {
      const { replacedBy } = now;
      const isOver = replacedBy === undefined || (yield* isSettled(replacedBy));
      return { status: isOver ? 400 : 100, receipts: [] };
    }
    default:
      return { status: 100, receipts: [] };
  }
});

const written = (receipt: Receipt.Receipt) => ({
  logs: receipt.logs.map(({ address, data, topics }) => ({
    address: Address.checksum(address),
    data,
    topics,
  })),
  status: receipt.status === "reverted" ? "0x0" : "0x1",
  blockHash: receipt.blockHash,
  blockNumber: quantity(receipt.blockNumber),
  gasUsed: quantity(receipt.gasUsed),
  transactionHash: receipt.transactionHash,
});

export const status = Effect.fnUntraced(function* (request: Request, id: string) {
  const batch = yield* batchOf(request, id);
  if (batch === undefined) {
    return yield* refusal(codes.unknownId, "The wallet does not know a batch of this id");
  }
  const { atomic, chainId, pending, whole } = batch;
  if (pending === undefined) {
    return yield* internal(
      "The wallet began this batch, and cannot say what came of it. It may have been sent: look in the wallet before you ask again",
    );
  }
  const { receipts, status } = yield* Effect.mapError(standing(pending, whole), (error) =>
    error._tag === "SignerError" && error.reason._tag === "UnknownBatch"
      ? refusal(codes.unknownId, "The wallet does not know a batch of this id any more")
      : error._tag === "CodecError"
        ? internal("The node of the wallet answered a receipt that cannot be read")
        : internal("The wallet could not find out where this batch stands: ask again"),
  );
  return {
    version: "2.0.0",
    id,
    chainId: quantity(chainId),
    status,
    atomic,
    receipts: receipts.map(written),
  };
});
