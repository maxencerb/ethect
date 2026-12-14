/**
 * Decoding node answers: the CPU cost per response, on real mainnet answers
 * (`src/fixtures`). Run with `vpx src/speed/rpc-decode.bench.ts [group…]`; a
 * group runs when its name contains one of the words given, all of them when none is.
 *
 * ```text
 * ethect                    what a method does today: `decodeResult` of its result
 *                           schema (built once per method), run. The decoder it reads off
 *                           the schema takes the answer, Schema what that one refuses. The
 *                           hex of the answer is checked by its shape, as where a program
 *                           says nothing
 * ethect (strict)           the same inside `Hex.withCheck("strict")`: every digit of every
 *                           hash, address and byte string is read
 * ethect (Schema alone)     Schema.decodeUnknownEffect of the result schema, run: what a
 *                           method did before the decoder
 * ethect (no checks)        Schema alone, with `disableChecks`: transformations and Schema
 *                           machinery without the regexes and range checks (splits the cost)
 * ethect (rebuilt)          the schemas rebuilt in src/speed/rpc/shapes.ts from the package's
 *                           primitives: a control, it must cost what `ethect` costs
 * ethect (union in order)   rebuilt, the transaction union as it was before it was indexed:
 *                           its six members tried in turn
 * ethect (type first)       the union in order, with `type` first in each transaction struct
 * ethect (lean schema)      rebuilt, with primitives that check in their transformation and
 *                           keep no check on the type side: what the package's one check
 *                           per value costs (kept: it checks what is encoded, and shapes the
 *                           values Schema generates)
 * ethect (hand-written)     a plain-JS validating fast path, Schema left for the error
 * viem                      its formatters: no validation, copies the wire object
 * ox                        X.fromRpc: no validation, copies the wire object
 * ```
 *
 * Every ethect variant is checked to give exactly what the built package gives
 * (values and key order; key order aside for `type first`, which moves `type`).
 * Across libraries, `same` compares a digest of the values every one decodes.
 */
import { Effect, Schema } from "effect";
import { Erc20, Ev, Hex } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import {
  Block as OxBlock,
  Log as OxLog,
  Transaction as OxTransaction,
  TransactionReceipt as OxReceipt,
} from "ox";
import {
  erc20Abi,
  formatBlock,
  formatLog,
  parseEventLogs,
  formatTransaction,
  formatTransactionReceipt,
} from "viem";
// not exported from the package root: what `getFeeHistory` applies to the answer
// @ts-expect-error a file of the package, not one of its entry points
import { formatFeeHistory } from "../../node_modules/viem/_esm/utils/formatters/feeHistory.js";
// not exported from the package root: what `Method` decodes a result with
import { decodeResult } from "../../node_modules/@ethect/core/dist/internal/codec.mjs";
import { wire } from "../fixtures/index.ts";
import { type CompareOptions, compare, type Contenders } from "../harness.ts";
import { assertSame, digest } from "./rpc/digest.ts";
import { hand, handPrimitives } from "./rpc/hand.ts";
import { lean, shapes, today } from "./rpc/shapes.ts";

const FILE = "rpc-decode";
const only = process.argv.slice(2);
const wanted = (group: string) => only.length === 0 || only.some((word) => group.includes(word));

const rebuilt = shapes({ primitives: today, typeFirst: false, sentinel: true });
const inOrder = shapes({ primitives: today, typeFirst: false });
const typeFirst = shapes({ primitives: today, typeFirst: true });
const leanSchema = shapes({ primitives: lean, typeFirst: false, sentinel: true });

const strictly = Hex.withCheck("strict");

/** What `Method` does with a result: `decodeResult`, built once, run here; and Schema alone. */
const effectOf = (schema: Schema.Top) => {
  const method = decodeResult("bench", schema as Schema.Codec<unknown>);
  const decode = Schema.decodeUnknownEffect(schema as Schema.Codec<unknown>);
  return {
    checked: (input: unknown) => Effect.runSync(method(input)),
    strict: (input: unknown) => Effect.runSync(strictly(method(input))),
    schema: (input: unknown) => Effect.runSync(decode(input)),
    unchecked: (input: unknown) => Effect.runSync(decode(input, { disableChecks: true })),
  };
};

type Key = keyof typeof hand;

/** The ethect contenders of one result, each checked against the built package. */
const ethect = (
  label: string,
  key: Key,
  method: Schema.Top,
  input: unknown,
  { withTypeFirst }: { readonly withTypeFirst: boolean },
): Contenders => {
  const built = effectOf(method);
  const contenders: Record<string, () => unknown> = {
    ethect: () => built.checked(input),
    "ethect (strict)": () => built.strict(input),
    "ethect (Schema alone)": () => built.schema(input),
    "ethect (no checks)": () => built.unchecked(input),
    "ethect (rebuilt)": () => Effect.runSync(decodeOf(rebuilt[key])(input)),
  };
  if (withTypeFirst) {
    contenders["ethect (union in order)"] = () => Effect.runSync(decodeOf(inOrder[key])(input));
    contenders["ethect (type first)"] = () => Effect.runSync(decodeOf(typeFirst[key])(input));
  }
  contenders["ethect (lean schema)"] = () => Effect.runSync(decodeOf(leanSchema[key])(input));
  contenders["ethect (hand-written)"] = () => hand[key](input);
  const reference = built.checked(input);
  const { ethect: _, ...variants } = contenders;
  assertSame(
    label,
    reference,
    Object.fromEntries(Object.entries(variants).map(([name, run]) => [name, run()])),
    ["ethect (type first)"],
  );
  return contenders;
};

const decoders = new WeakMap<object, (input: unknown) => Effect.Effect<unknown, unknown>>();
const decodeOf = (schema: Schema.Top) => {
  let decode = decoders.get(schema);
  if (decode === undefined) {
    decode = Schema.decodeUnknownEffect(schema as Schema.Codec<unknown>);
    decoders.set(schema, decode);
  }
  return decode;
};

const run = async (group: string, contenders: () => Contenders, options: CompareOptions = {}) => {
  if (wanted(group)) await compare(FILE, group, contenders(), options);
};

const block = wire.block();
const receipts = wire.receipts();
const logs = wire.logs();
const feeHistory = wire.feeHistory();
const transaction = wire.transaction();
const receipt = wire.receipt();

const fullBlockResult = Eth.getBlockByNumber.variants[1].result;

await run(
  "decode: block, 295 full txs (eth_getBlockByNumber)",
  () => ({
    ...ethect("block", "getBlockFull", fullBlockResult, block, { withTypeFirst: true }),
    viem: () => formatBlock(block),
    ox: () => OxBlock.fromRpc(block),
  }),
  { same: digest.block },
);

await run(
  "decode: 295 receipts, 618 logs (eth_getBlockReceipts)",
  () => ({
    ...ethect("receipts", "getBlockReceipts", Eth.getBlockReceipts.result, receipts, {
      withTypeFirst: false,
    }),
    viem: () => receipts.map((each) => formatTransactionReceipt(each)),
    ox: () => receipts.map((each) => OxReceipt.fromRpc(each)),
  }),
  { same: digest.receipts as (result: unknown) => unknown },
);

await run(
  "decode: 5,000 logs (eth_getLogs)",
  () => ({
    ...ethect("logs", "getLogs", Eth.getLogs.result, logs, { withTypeFirst: false }),
    viem: () => logs.map((each) => formatLog(each)),
    ox: () => logs.map((each) => OxLog.fromRpc(each)),
  }),
  { same: digest.logs as (result: unknown) => unknown },
);

await run(
  "decode: fee history, 1,024 blocks x 5 percentiles (eth_feeHistory)",
  () => ({
    ...ethect("feeHistory", "feeHistory", Eth.feeHistory.result, feeHistory, {
      withTypeFirst: false,
    }),
    viem: () => formatFeeHistory(feeHistory),
  }),
  { same: digest.feeHistory },
);

await run(
  "decode: one EIP-1559 transaction (eth_getTransactionByHash)",
  () => ({
    ...ethect("transaction", "getTransaction", Eth.getTransactionByHash.result, transaction, {
      withTypeFirst: true,
    }),
    viem: () => formatTransaction(transaction),
    ox: () => OxTransaction.fromRpc(transaction),
  }),
  { same: digest.transaction },
);

await run(
  "decode: one receipt with 9 logs (eth_getTransactionReceipt)",
  () => ({
    ...ethect("receipt", "getTransactionReceipt", Eth.getTransactionReceipt.result, receipt, {
      withTypeFirst: false,
    }),
    viem: () => formatTransactionReceipt(receipt),
    ox: () => OxReceipt.fromRpc(receipt),
  }),
  { same: digest.receipt },
);

// --- after the wire decode: the events of 1,000 Transfer logs -----------------------------------

{
  const thousand = logs.slice(0, 1000);
  const ethectLogs = effectOf(Eth.getLogs.result).checked(thousand) as ReadonlyArray<any>;
  const viemLogs = thousand.map((each) => formatLog(each));
  await run(
    "events: 1,000 Transfer logs to events, after the wire decode",
    () => ({
      "ethect (Ev.decode)": () => Ev.decode(Erc20.Transfer, ethectLogs),
      "viem (parseEventLogs)": () =>
        parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: viemLogs }),
    }),
    {
      same: (list: any) =>
        list
          .map((each: any) => {
            const args = each.args ?? each;
            return `${String(args.from).toLowerCase()}>${String(args.to).toLowerCase()}:${args.value}`;
          })
          .join("\n"),
    },
  );
}

// --- the transaction union, member by member: indexed, and in order as it was ---------------

const firstOfType = (type: string) => block.transactions.find((tx: any) => tx.type === type);
const memberOf: Record<string, keyof typeof rebuilt.members> = {
  "0x0": "legacy",
  "0x2": "eip1559",
  "0x3": "eip4844",
  "0x4": "eip7702",
};
for (const type of ["0x0", "0x2", "0x3", "0x4"]) {
  const tx = firstOfType(type);
  const name = memberOf[type]!;
  await run(
    `union: one ${name} transaction, the union vs its member alone`,
    () => ({
      "ethect (union, today)": () => Effect.runSync(decodeOf(rebuilt.transaction)(tx)),
      "ethect (member alone)": () => Effect.runSync(decodeOf(rebuilt.members[name])(tx)),
      "ethect (union in order)": () => Effect.runSync(decodeOf(inOrder.transaction)(tx)),
      "ethect (union, type first)": () => Effect.runSync(decodeOf(typeFirst.transaction)(tx)),
      viem: () => formatTransaction(tx),
    }),
    { same: digest.transaction },
  );
}

// --- per value: one primitive, today vs lean vs plain ------------------------------------------

const sample = logs[0];
const primitive = (name: keyof typeof today, value: string) =>
  run(
    `primitive: one ${name} (${value.length} chars)`,
    () => ({
      "ethect (today)": () => Effect.runSync(decodeOf(today[name])(value)),
      "ethect (lean schema)": () => Effect.runSync(decodeOf(lean[name])(value)),
      "plain JS (validated)": () => handPrimitives[name](value),
      "plain JS (no validation)": () =>
        name === "quantity" ? BigInt(value) : name === "quantityNumber" ? Number(value) : value,
    }),
    { same: (result) => String(result) },
  );
await primitive("hash", sample.blockHash);
await primitive("address", sample.address);
await primitive("quantity", sample.blockNumber);
