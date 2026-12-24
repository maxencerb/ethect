/**
 * Several calls as an app asks for them (EIP-5792), over whichever signer sends.
 *
 * ```text
 * wallet_sendCalls        the signer takes them as one          atomic
 *                         it does not, and the app requires it  5760, and nothing is sent
 *                         it does not, and the app does not     one transaction for each
 *                         some went out, and one was refused    the id: what is out is followed
 *                         → { id }, with the hashes when they are known (CAIP-345)
 * wallet_getCallsStatus   100   a transaction is not in a block yet
 *                         200   all of it succeeded
 *                         400   the signer gave up on them
 *                         500   all of it failed
 *                         600   some of it succeeded
 * ```
 */
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { Effect } from "effect";
import * as Address from "@ethect/core/Address";
import { Sender } from "@ethect/core/Signer";
import type * as Tx from "@ethect/core/Tx";
import * as Eth from "@ethect/core/rpc/Eth";
import type * as Receipt from "@ethect/core/rpc/Receipt";
import { Refusal } from "../protocol/messages.ts";
import * as Namespaces from "../protocol/namespaces.ts";
import { codes } from "./codes.ts";
import { refusalOf } from "./refusals.ts";
import { type Ask, type Batch, type Request, Wallet } from "./service.ts";

type Calls = Extract<Ask, { readonly _tag: "Calls" }>;

export const quantity = (value: number | bigint): string => `0x${value.toString(16)}`;

const internal = (message: string) => new Refusal({ code: codes.internal, message });

/** A batch that was sent for this session, if there is one under this id. */
const batchOf = Effect.fnUntraced(function* ({ session }: Request, id: string) {
  const { batches } = yield* Wallet;
  return yield* Effect.mapError(batches.get(session, id), () =>
    internal("The wallet could not read what it kept of its batches"),
  );
});

/** What an app is told of calls that are out. */
const answered = ({ id, pending, whole }: Batch) => ({
  id,
  // An app that has the hashes may ask a node, and would take a part for the whole.
  ...(pending._tag === "Transactions" && whole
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
  const {
    atomicRequired,
    calls,
    capabilities,
    from,
    id = `0x${bytesToHex(randomBytes(32))}`,
  } = ask;
  const { chainId, session } = request;
  if ((yield* batchOf(request, id)) !== undefined) {
    return yield* new Refusal({
      code: codes.duplicateId,
      message: "The wallet has sent a batch of this id already",
    });
  }
  const refused = (error: Parameters<typeof refusalOf>[0]) => refusalOf(error, true);
  const able = yield* Effect.mapError(sender.capabilities(from, chainId), (error) =>
    refusalOf(error, false),
  );
  const atomic = atomicRequired || calls.length === 1 || able.atomic !== "unsupported";
  const sending = sender.submit({ calls, atomic, from, chainId, id, capabilities }).pipe(
    Effect.map((pending): Omit<Batch, "id"> => ({ pending, atomic, whole: true })),
    Effect.catchTag("TxPartial", ({ sent }) =>
      Effect.succeed<Omit<Batch, "id">>({ pending: sent, atomic: false, whole: false }),
    ),
    Effect.mapError(refused),
  );
  // Once they are out, what is out is kept, whoever stops waiting for it.
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const batch: Batch = { id, ...(yield* restore(sending)) };
      yield* Effect.catch(batches.set(session, batch), (error) =>
        Effect.logWarning(error.message, error),
      );
      return answered(batch);
    }),
  );
});

/** Where calls that are out stand, as the node has them. */
const standing = Effect.fnUntraced(function* ({ pending, whole }: Batch) {
  const of = (hashes: Tx.Transactions["hashes"]) =>
    Effect.map(
      Effect.forEach(hashes, (hash) => Eth.getTransactionReceipt(hash), { concurrency: 10 }),
      (receipts) => {
        const mined = receipts.filter((receipt) => receipt !== null);
        if (mined.length < receipts.length) return { status: 100, receipts: [] };
        const good = mined.filter(({ status }) => status !== "reverted").length;
        const status = good === 0 ? 500 : good === mined.length && whole ? 200 : 600;
        return { status, receipts: mined };
      },
    );
  if (pending._tag === "Transactions") return yield* of(pending.hashes);
  const { status } = yield* Sender;
  const now = yield* status(pending);
  switch (now._tag) {
    case "included": {
      const read = yield* of(now.hashes);
      return now.hashes.length === 0 ? { ...read, status: 200 } : read;
    }
    case "reverted":
      return { ...(yield* of(now.hashes)), status: 500 };
    case "dropped":
      return { status: 400, receipts: [] };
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
    return yield* new Refusal({
      code: codes.unknownId,
      message: "The wallet has sent no batch of this id for this session",
    });
  }
  const { receipts, status } = yield* Effect.mapError(standing(batch), (error) =>
    error._tag === "SignerError" && error.reason === "UnknownBatch"
      ? new Refusal({
          code: codes.unknownId,
          message: "The wallet does not know this batch any more",
        })
      : error._tag === "CodecError"
        ? internal("The node of the wallet answered a receipt that cannot be read")
        : refusalOf(error, false),
  );
  return {
    version: "2.0.0",
    id,
    chainId: quantity(batch.pending.chainId),
    status,
    atomic: batch.atomic,
    receipts: receipts.map(written),
  };
});
