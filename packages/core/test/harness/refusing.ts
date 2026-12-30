import { Effect } from "effect";
import { TransportError } from "../../src/errors/TransportError.ts";
import { RpcError, Transport } from "../../src/index.ts";

/** What a node does not do. */
export interface Refusals {
  /** Methods it does not have: answered `-32601`, or what `says` holds, which may be no JSON-RPC. */
  readonly methods?: ReadonlyArray<string>;
  readonly says?: { readonly code: number; readonly message: string } | TransportError;
  /** `eth_call` and `eth_estimateGas` with a state override: answered `-32602`. */
  readonly stateOverrides?: boolean;
  /** `eth_call` and `eth_estimateGas` with a block override: answered `-32602`, as Scroll does. */
  readonly blockOverrides?: boolean;
  /** `eth_newFilter` and every other filter method: answered `-32601`. */
  readonly filters?: boolean;
  /** `eth_getLogs` over more blocks than this: answered `-32005`. */
  readonly maxRange?: number;
}

const filters = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
];

const refuse = (code: number, message: string) => Effect.fail(RpcError.fromWire({ code, message }));

const isRecord = (value: unknown): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null;

/**
 * Runs an effect against a node that refuses what `refusals` say, and serves
 * the rest as the transport in context does: for the paths a program falls
 * back on.
 */
export const over = (refusals: Refusals) =>
  Effect.updateService(Transport.Transport, (inner) => {
    const absent = new Set([...(refusals.methods ?? []), ...(refusals.filters ? filters : [])]);

    /** The number of a block of a log filter: its own, the head for a tag or for none. */
    const number = (block: unknown) =>
      typeof block === "string" && block.startsWith("0x")
        ? Effect.succeed(BigInt(block))
        : block === "earliest"
          ? Effect.succeed(0n)
          : Effect.map(inner.request("eth_blockNumber", []), (head) => BigInt(head as string));

    /** How many blocks a log filter spans. One named by its hash is one block. */
    const span = (filter: unknown) =>
      !isRecord(filter) || "blockHash" in filter
        ? Effect.succeed(1n)
        : Effect.zipWith(number(filter["fromBlock"]), number(filter["toBlock"]), (from, to) =>
            to < from ? 0n : to - from + 1n,
          );

    return Transport.Transport.of({
      request: (method, params) =>
        Effect.gen(function* () {
          const args = Array.isArray(params) ? (params as ReadonlyArray<unknown>) : [];
          if (absent.has(method)) {
            const { says } = refusals;
            if (says instanceof TransportError) return yield* Effect.fail(says);
            const { code, message } = says ?? {
              code: -32601,
              message: `the method ${method} does not exist`,
            };
            return yield* refuse(code, message);
          }
          const overridden = method === "eth_call" || method === "eth_estimateGas";
          if (refusals.stateOverrides && overridden && args.length > 2) {
            return yield* refuse(-32602, "too many arguments, want at most 2");
          }
          if (refusals.blockOverrides && overridden && args.length > 3) {
            return yield* refuse(-32602, "too many arguments, want at most 3");
          }
          const { maxRange } = refusals;
          if (maxRange !== undefined && method === "eth_getLogs") {
            if ((yield* span(args[0])) > BigInt(maxRange)) {
              return yield* refuse(-32005, `query exceeds max block range ${maxRange}`);
            }
          }
          return yield* inner.request(method, params);
        }),
    });
  });
