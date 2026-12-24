/** A node a test writes, for what a real one does not do on demand: it counts late, it forgets. */
import { Effect, Logger } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Hex, RpcError, Transport, TransportError, type Tx } from "../../../src/index.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { alice, bob, pay, sent } from "./kit.ts";

const unreachable = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

/** Every field set but the nonce: a send has nothing to ask of the node. */
export const set = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
/** The fees set and the gas left to the node. */
export const open = {
  maxFeePerGas: set.maxFeePerGas,
  maxPriorityFeePerGas: set.maxPriorityFeePerGas,
};
/** More fees, at a nonce that was used. */
export const instead = (nonce: number) => ({ ...set, nonce, maxFeePerGas: 2n * set.maxFeePerGas });

export const nonceOf = (raw: Hex.Hex) => parseTransaction(raw).nonce!;
export const valueOf = (raw: Hex.Hex) => parseTransaction(raw).value ?? 0n;

/** Alice pays bob, and does not wait. */
export const send = (fields: Tx.Fields = set, value = 1n) =>
  sent(alice.address, [pay(bob.address, value)], { fields });

/** A node with a pool: it counts up to the first nonce it has nothing at, and can forget. */
export const pool = () => {
  /** What it has at each nonce. */
  const has = new Map<number, Hex.Hex>();
  const asked: Array<string> = [];
  const sends: Array<Hex.Hex> = [];
  const logs: Array<string> = [];
  const state = {
    /** What it counts, when that is not what it has. */
    count: undefined as number | undefined,
    /** How many it has mined. */
    mined: 0,
    /** What it refuses, and with which words. */
    refuses: (_raw: Hex.Hex): string | Transport.Error | undefined => undefined,
    /** How long it takes to count, to measure gas, and to answer a transaction: milliseconds. */
    countsIn: 0,
    measuresIn: 0,
    answersIn: 0,
    /** The gas it measures, whatever is asked, and its gas price: it has none unless it is set. */
    gas: "0x5208",
    price: undefined as Hex.Hex | undefined,
    /** Whether it shows a transaction it has, or what it says when it is asked. */
    shows: false as boolean | Transport.Error,
    /** Whether what is sent gets no answer. The node may have it all the same. */
    silent: false,
  };
  const count = () => {
    let next = 0;
    while (has.has(next)) next++;
    return state.count ?? next;
  };
  /** What it shows of a transaction: nothing, unless a test says that it shows what it has. */
  const shown = (hash: string) =>
    state.shows === true && [...has.values()].some((raw) => keccak256(raw) === hash)
      ? { hash }
      : null;
  const late = <A>(value: () => A, millis: number) => {
    const answer = Effect.sync(value);
    return millis === 0 ? answer : Effect.delay(answer, millis);
  };
  const take = (raw: Hex.Hex) => {
    sends.push(raw);
    const refused = state.refuses(raw);
    if (refused !== undefined) {
      const refusing = Effect.fail(typeof refused === "string" ? refusal(refused) : refused);
      return Effect.andThen(
        late(() => undefined, state.answersIn),
        refusing,
      );
    }
    if (state.silent) {
      has.set(nonceOf(raw), raw);
      return Effect.fail(unreachable);
    }
    if (has.get(nonceOf(raw)) === raw) return Effect.fail(refusal("already known"));
    has.set(nonceOf(raw), raw);
    return late(() => keccak256(raw), state.answersIn);
  };
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
        asked.push(method);
        switch (method) {
          case "eth_chainId":
            return Effect.succeed("0x7a69");
          case "eth_getCode":
            // the contract that a test delegates to is there, and no account runs one
            return Effect.succeed(
              (params as ReadonlyArray<string>)[0]!.toLowerCase() === simple7702.address
                ? simple7702.code
                : "0x",
            );
          case "eth_estimateGas":
            return late(() => state.gas, state.measuresIn);
          case "eth_getTransactionByHash":
            return typeof state.shows === "boolean"
              ? Effect.succeed(shown((params as ReadonlyArray<string>)[0]!))
              : Effect.fail(state.shows);
          case "eth_getTransactionCount":
            return late(() => {
              const isLatest = (params as ReadonlyArray<unknown>)[1] === "latest";
              return `0x${(isLatest ? state.mined : count()).toString(16)}`;
            }, state.countsIn);
          case "eth_sendRawTransaction":
            return take((params as ReadonlyArray<Hex.Hex>)[0]!);
          // held until its block, which never comes here
          case "eth_sendRawTransactionSync":
            return Effect.andThen(take((params as ReadonlyArray<Hex.Hex>)[0]!), Effect.never);
          case "eth_getBlockByNumber":
          case "eth_gasPrice":
            if (state.price !== undefined) {
              return Effect.succeed(method === "eth_gasPrice" ? state.price : null);
            }
          // falls through
          default:
            return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
        }
      }),
  });
  return {
    state,
    sends,
    has,
    /** What was logged, and at a warning. */
    logs,
    warnings: () => logs.filter((line) => line.includes("level=WARN")),
    /** What was paid by the transactions it has that can be mined, in order. */
    paid: () => {
      const values: Array<bigint> = [];
      for (let nonce = 0; has.has(nonce); nonce++) values.push(valueOf(has.get(nonce)!));
      return values;
    },
    /** Loses what it has, ten seconds later: a signer takes what it just sent to be there. */
    forget: (...nonces: ReadonlyArray<number>) =>
      Effect.map(TestClock.adjust("10 seconds"), () => {
        for (const nonce of nonces) has.delete(nonce);
      }),
    count: (method: string) => asked.filter((one) => one === method).length,
    /** What an effect asks, in order. */
    asks: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const from = asked.length;
        return Effect.map(effect, () => asked.slice(from));
      }),
    provide: <A, E, R>(effect: Effect.Effect<A, E, R | Transport.Transport>) =>
      effect.pipe(
        Effect.provideService(Transport.Transport, transport),
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      ),
  };
};
