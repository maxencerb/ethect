import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Random, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Block, Ev, Hash, type Hex, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "../events/kit.ts";
import * as MockNode from "../events/mockNode.ts";
import { noting, poll, until } from "../events/unit.ts";
import { chain } from "../harness/chains.ts";
import { reasonOf } from "../harness/reasonOf.ts";

// A filter is on one node. Nodes number their filters, so two of them use the same id: what another
// node answers for it is of a contract that nobody asked for.

const hashOf = (of: string) => Hash.keccak256Utf8(of);

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node is away",
});

/** A node that numbers its filters from 1. One gives a hash of its own, which says whose it is. */
interface Node {
  fails: Transport.Error | undefined;
  readonly filters: Map<string, Hex.Hex>;
  readonly calls: Array<string>;
  readonly connector: Transport.Connector;
  /** Makes a filter, for whoever asks. */
  readonly install: (who: string) => string;
}

const node = (name: string): Node => {
  const self: Node = {
    fails: undefined,
    filters: new Map(),
    calls: [],
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method, params) =>
          Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
            if (method === "eth_chainId") return Effect.succeed("0x1");
            const id = String((params as ReadonlyArray<unknown>)[0]);
            self.calls.push(method.startsWith("eth_new") ? method : `${method} ${id}`);
            if (self.fails !== undefined) return Effect.fail(self.fails);
            if (method.startsWith("eth_new")) return Effect.succeed(self.install("the program"));
            if (method === "eth_uninstallFilter") return Effect.succeed(self.filters.delete(id));
            const held = self.filters.get(id);
            return held === undefined
              ? Effect.fail(RpcError.fromWire({ code: -32000, message: "filter not found" }))
              : Effect.succeed(method === "eth_getFilterChanges" ? [held] : []);
          }),
      }),
    ),
    install: (who: string) => {
      const id = `0x${(self.filters.size + 1).toString(16)}`;
      self.filters.set(id, hashOf(`${name}, for ${who}`));
      return id;
    },
  };
  return self;
};

type Members = readonly [Transport.Connector, Transport.Connector];

/** Each way to make one transport of two nodes, whose requests may go to either. */
const ways = {
  fallback: (members: Members) => Transport.fallback(members),
  weighted: ([a, b]: Members) =>
    Transport.weighted([
      [a, 1],
      [b, 1],
    ]),
  /** The first that is there: a function of the program, that knows nothing of filters. */
  routed: (members: Members) =>
    Transport.routed(members, (request, [a, b]) =>
      Effect.catch(a.request(request), () => b.request(request)),
    ),
};

/** Runs a program over both nodes. A draw of the first member, each time. */
const over =
  (connector: Transport.Connector) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    program.pipe(
      Effect.provideService(Transport.Retries, { while: () => false }),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0,
      }),
      Effect.provide(Transport.bare(chain(1).pipe(connector))),
    );

const makers = {
  eth_newFilter: Eth.newFilter({}),
  eth_newBlockFilter: Eth.newBlockFilter(),
  eth_newPendingTransactionFilter: Eth.newPendingTransactionFilter(),
};

for (const [way, merged] of Object.entries(ways)) {
  describe(`a filter over Transport.${way}`, () => {
    for (const [method, make] of Object.entries(makers)) {
      it.effect(`is asked of the node that made it, and of no other: ${method}`, () =>
        Effect.gen(function* () {
          const [a, b] = [node("a"), node("b")];
          a.install("somebody else");
          yield* Effect.gen(function* () {
            // the first one is away for a moment: the second one makes the filter
            a.fails = down;
            const id = yield* make;
            a.fails = undefined;
            yield* TestClock.adjust("1 minute");
            a.calls.length = 0;
            b.calls.length = 0;
            assert.deepStrictEqual(yield* Eth.getFilterChanges(id), [hashOf("b, for the program")]);
            assert.deepStrictEqual(yield* Eth.getFilterLogs(id), []);
            assert.isTrue(yield* Eth.uninstallFilter(id));
            assert.deepStrictEqual(a.calls, []);
            assert.deepStrictEqual(b.calls, [
              "eth_getFilterChanges 0x1",
              "eth_getFilterLogs 0x1",
              "eth_uninstallFilter 0x1",
            ]);
            assert.strictEqual(a.filters.size, 1);
          }).pipe(over(merged([a.connector, b.connector])));
        }),
      );
    }

    it.effect("is not mixed up with one of another node that has the same number", () =>
      Effect.gen(function* () {
        const [a, b] = [node("a"), node("b")];
        yield* Effect.gen(function* () {
          const ofA = yield* Eth.newFilter({});
          a.fails = down;
          const ofB = yield* Eth.newFilter({});
          a.fails = undefined;
          assert.notStrictEqual(ofA, ofB);
          assert.deepStrictEqual(yield* Eth.getFilterChanges(ofB), [hashOf("b, for the program")]);
          assert.deepStrictEqual(yield* Eth.getFilterChanges(ofA), [hashOf("a, for the program")]);
        }).pipe(over(merged([a.connector, b.connector])));
      }),
    );

    it.effect("fails when its node is away: the other one is not asked", () =>
      Effect.gen(function* () {
        const [a, b] = [node("a"), node("b")];
        b.install("somebody else");
        yield* Effect.gen(function* () {
          const id = yield* Eth.newFilter({});
          a.fails = down;
          const error = yield* Effect.flip(Eth.getFilterChanges(id));
          assert.deepStrictEqual(b.calls, []);
          if (way === "routed") return assert.strictEqual(error, down);
          // it is gone, as a node says it of one that it forgot: the program makes another one
          assert(error._tag === "RpcError");
          assert.strictEqual(error.code, -32000);
          assert.include(error.message, "filter not found");
          assert.include(error.message, down.message);
          const next = yield* Eth.newFilter({});
          assert.deepStrictEqual(yield* Eth.getFilterChanges(next), [hashOf("b, for the program")]);
        }).pipe(over(merged([a.connector, b.connector])));
      }),
    );

    it.effect(
      "does not cool down for a method that its node lacks: the filter is still there",
      () =>
        Effect.gen(function* () {
          const [a, b] = [node("a"), node("b")];
          b.install("somebody else");
          yield* Effect.gen(function* () {
            const id = yield* Eth.newFilter({});
            const lacks = RpcError.fromWire({ code: -32601, message: "no such method" });
            a.fails = lacks;
            assert.strictEqual(yield* Effect.flip(Eth.getFilterLogs(id)), lacks);
            a.fails = undefined;
            assert.deepStrictEqual(yield* Eth.getFilterChanges(id), [hashOf("a, for the program")]);
            assert.deepStrictEqual(b.calls, []);
          }).pipe(over(merged([a.connector, b.connector])));
        }),
    );

    it.effect("gives what its node says of it: another one is not asked", () =>
      Effect.gen(function* () {
        const [a, b] = [node("a"), node("b")];
        b.install("somebody else");
        yield* Effect.gen(function* () {
          const id = yield* Eth.newFilter({});
          a.filters.clear();
          const error = yield* Effect.flip(Eth.getFilterChanges(id));
          assert.strictEqual(error.message, "filter not found");
          assert.deepStrictEqual(b.calls, []);
        }).pipe(over(merged([a.connector, b.connector])));
      }),
    );
  });
}

describe("a filter over several nodes", () => {
  it.effect("is found through a merged transport that is a member of another", () =>
    Effect.gen(function* () {
      const [a, b, c] = [node("a"), node("b"), node("c")];
      for (const each of [a, b]) each.install("somebody else");
      yield* Effect.gen(function* () {
        a.fails = down;
        b.fails = down;
        const ofC = yield* Eth.newFilter({});
        b.fails = undefined;
        yield* TestClock.adjust("1 minute");
        const ofB = yield* Eth.newFilter({});
        a.fails = undefined;
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(yield* Eth.getFilterChanges(ofC), [hashOf("c, for the program")]);
        assert.deepStrictEqual(yield* Eth.getFilterChanges(ofB), [hashOf("b, for the program")]);
        assert.deepStrictEqual(a.calls, ["eth_newFilter", "eth_newFilter"]);
      }).pipe(
        over(Transport.fallback([Transport.fallback([a.connector, b.connector]), c.connector])),
      );
    }),
  );

  it.effect("is gone when its node is over its rate, and is not taken for a rate limit", () =>
    Effect.gen(function* () {
      const [a, b] = [node("a"), node("b")];
      yield* Effect.gen(function* () {
        const id = yield* Eth.newFilter({});
        a.fails = RpcError.fromWire({ code: 429, message: "Too Many Requests" });
        const error = yield* Effect.flip(Eth.getFilterChanges(id));
        assert.deepStrictEqual(reasonOf(error), { _tag: "InvalidInput" });
        // it cools down, as after any other request: the next filter is not asked of it
        const next = yield* Eth.newFilter({});
        assert.deepStrictEqual(yield* Eth.getFilterChanges(next), [hashOf("b, for the program")]);
        assert.deepStrictEqual(a.calls, ["eth_newFilter", "eth_getFilterChanges 0x1"]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("is gone when no member of the list made it", () =>
    Effect.gen(function* () {
      const [a, b] = [node("a"), node("b")];
      for (const each of [a, b]) each.install("somebody else");
      yield* Effect.gen(function* () {
        for (const id of ["0x1", "0x", "0xffff1", `0x${"ab".repeat(16)}`] as const) {
          const error = yield* Effect.flip(Eth.getFilterChanges(id));
          assert.include(error.message, "filter not found");
        }
        assert.deepStrictEqual([...a.calls, ...b.calls], []);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("stays with the `while` of the program: a failure it keeps is given as it is", () =>
    Effect.gen(function* () {
      const [a, b] = [node("a"), node("b")];
      yield* Effect.gen(function* () {
        const id = yield* Eth.newFilter({});
        a.fails = down;
        assert.strictEqual(yield* Effect.flip(Eth.getFilterChanges(id)), down);
        a.fails = undefined;
        assert.deepStrictEqual(yield* Eth.getFilterChanges(id), [hashOf("a, for the program")]);
      }).pipe(over(Transport.fallback([a.connector, b.connector], { while: () => false })));
    }),
  );

  it.effect(
    "Ev.watch goes on at another node when the one of its filter goes, every event once",
    () =>
      Effect.gen(function* () {
        const nodes = [MockNode.make({ length: 3 }), MockNode.make({ length: 3 })] as const;
        const isAway = [false, false];
        const emit = () => nodes.forEach((each) => each.emit());
        const connectors = nodes.map(({ transport }, index) =>
          Transport.fromLayer(
            Layer.succeed(Transport.Transport)({
              request: (method, params) =>
                Effect.suspend(() =>
                  isAway[index] ? Effect.fail(down) : transport.request(method, params),
                ),
            }),
          ),
        );
        // somebody else has a filter at the second node, under the number the first one gives
        nodes[1].answer("eth_newFilter", [{}]);
        const { height } = yield* Effect.succeed({ height: nodes[0].chain.at().number });
        assert.strictEqual(nodes[1].chain.at().number, height);
        yield* Effect.gen(function* () {
          const { seen, has } = yield* noting(
            Ev.watch(Transfer, { address: MockNode.token, fromBlock: 0n }).pipe(
              Stream.map(told),
              Stream.provideService(Ev.Source, Ev.filter),
            ),
          );
          yield* until(() => nodes[0].called("eth_getFilterChanges").length === 0);
          emit();
          yield* poll;
          yield* has(1);
          isAway[0] = true;
          emit();
          yield* poll;
          yield* has(2);
          isAway[0] = false;
          yield* TestClock.adjust("1 minute");
          emit();
          yield* poll;
          yield* has(3);
          assert.deepStrictEqual(seen, ["+1@3", "+2@4", "+3@5"]);
          assert.strictEqual(nodes[1].called("eth_newFilter").length, 2);
        }).pipe(
          Effect.provide(
            Transport.bare(chain(1).pipe(Transport.fallback([connectors[0]!, connectors[1]!]))),
          ),
          Effect.provideService(Block.Interval, "1 second"),
          Effect.scoped,
        );
      }),
  );
});
