/**
 * The calls that an app gives the owners of the Safe, and where each batch stands.
 *
 * ```text
 * a status               100 until it is executed, 200 executed, 400 replaced, 500 failed or reverted.
 *                        Asked every 2 seconds at most for one id, and every 15 once it has been 7 minutes:
 *                        a question that comes sooner waits its turn
 *   Safe{Wallet} cannot  asked again for ten minutes. For one minute when it never said anything of this
 *   say                  id to this page: one of the page before, whose prompt was closed with it, is
 *                        known to nobody. Then it fails, and says to look in the queue of the Safe
 *   by the id of the app 100 while the prompt is open, then that of the safeTxHash it was answered with
 * ```
 */
import { Effect, Schema } from "effect";
import { isOf } from "../../internal/isOf.ts";
import { now } from "../../internal/now.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getTransactionReceipt } from "../../rpc/namespaces/eth/transactions.ts";
import { Transport } from "../../transport/service.ts";
import { pause } from "../waiting.ts";
import { asking, type Identity } from "./answers.ts";
import type { Prompt } from "./prompt.ts";
import { type Refusal, refusalOf, refuse } from "./refusal.ts";
import { patiently } from "./status.ts";

const sendTransactions = asking("sendTransactions", Schema.Struct({ safeTxHash: Hash.schema }));

/** A call as either method that sends one has it. */
interface Call {
  readonly to?: Address.Address | null | undefined;
  readonly data?: Hex.Hex | undefined;
  readonly value?: bigint | undefined;
}

const statusCodes = {
  Confirming: 100,
  Confirmed: 100,
  NonceUsed: 100,
  Executed: 200,
  Failed: 500,
  Replaced: 400,
};

/** The batches of a page: `page` is the node of the Safe. */
export const batches = (safe: Identity, page: Transport["Service"], prompt: Prompt) => {
  /** What Safe{Wallet} gave this page as an id, or has answered about. */
  const heardOf = new Set<string>();

  /** Gives the calls to the owners. What it answers is no transaction hash. */
  const send = Effect.fnUntraced(function* (calls: ReadonlyArray<Call>) {
    const txs = calls.flatMap(({ data = "0x", to, value = 0n }) =>
      to ? [{ to, value: value.toString(), data }] : [],
    );
    if (txs.length < calls.length) {
      return yield* refuse(codes.InvalidParams, "A Safe deploys nothing: a call needs a `to`");
    }
    const { safeTxHash } = yield* prompt(sendTransactions({ txs }, { timeout: "Infinity" }));
    heardOf.add(safeTxHash);
    return safeTxHash;
  });

  /**
   * What became of the prompt of each batch that came with an id of the app: whoever gave up before the
   * owner answered has that id alone, and Safe{Wallet} never hears of it.
   */
  const named = new Map<string, Hash.Hash | "open" | "unsent">();

  /** The same, under the id that the app gave the batch. */
  const sendAs = Effect.fnUntraced(function* (id: string, calls: ReadonlyArray<Call>) {
    named.set(id, "open");
    const hash = yield* send(calls).pipe(
      Effect.onError(() => Effect.sync(() => named.set(id, "unsent"))),
    );
    named.set(id, hash);
    return hash;
  });

  /** Since when each batch is asked about, and when it may be again. */
  const turns = new Map<string, { readonly since: number; readonly turn: number }>();
  /**
   * A wait asks at each block, for days when the owners take days, and Safe's service counts the
   * questions. They are 2 seconds apart, then a thirtieth of the time it has been, up to 15 seconds.
   * An answer is never kept for the next one. The last block of a chain that stops would be
   * told what was true before it, and nothing would ask again.
   */
  const paced = Effect.fnUntraced(function* (id: string) {
    const asked = yield* now;
    const { since, turn } = turns.get(id) ?? { since: asked, turn: asked };
    const next = Math.max(turn, asked);
    turns.set(id, { since, turn: next + pause(next - since, 2_000) });
    yield* Effect.sleep(next - asked);
    const limit = heardOf.has(id) ? "10 minutes" : "1 minute";
    const status = yield* Effect.mapError(patiently(safe, id, limit), (error) => {
      const { code, message } = refusalOf(error);
      const why = "it does not know it, or the service of Safe is away";
      return {
        code,
        message: `Safe{Wallet} cannot say where ${id} stands: ${why}. Look in the queue of the Safe before you send it again (${message})`,
      };
    });
    heardOf.add(id);
    return status;
  });

  const callsStatus = Effect.fnUntraced(function* (id: string) {
    const known = { version: "2.0.0", id, chainId: safe.chainId, atomic: true };
    const hash = named.get(id) ?? id;
    if (hash === "open") return { ...known, status: 100, receipts: [] };
    if (!Schema.is(Hash.schema)(hash)) {
      return yield* refuse(codes.UnknownBundleId, `${id} is no transaction of a Safe`);
    }
    const status = yield* paced(hash);
    const code = statusCodes[status._tag];
    if (!("hash" in status)) return { ...known, status: code, receipts: [] };
    const receipt = yield* getTransactionReceipt(status.hash).pipe(
      Effect.provideService(Transport, page),
      Effect.mapError(({ message }): Refusal => ({ code: codes.InternalError, message })),
    );
    // The node may be behind the service: it is in a block when the node has its receipt.
    if (receipt === null || !isOf(status.hash, receipt.transactionHash)) {
      return { ...known, status: 100, receipts: [] };
    }
    // The calls may fail in a transaction that did not. One that reverted after all, in another
    // block than the service saw it in, is what the node says it is.
    const failed = status._tag === "Failed" || receipt.status === "reverted";
    const ran: "success" | "reverted" = failed ? "reverted" : "success";
    return { ...known, status: failed ? 500 : code, receipts: [{ ...receipt, status: ran }] };
  });

  return { send, sendAs, callsStatus };
};
