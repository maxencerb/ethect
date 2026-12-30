import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Random, Redacted, Result } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { reasonOf } from "../harness/reasonOf.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain } from "../harness/chains.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { pusher } from "../harness/pushers.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** A node of a test. It says its chain, and answers every other call with its height. */
interface Node {
  /** The methods it was asked, in order. */
  readonly calls: Array<string>;
  /** What it fails with from now on. A failure of the transport fails `eth_chainId` too. */
  fails: Transport.Error | undefined;
  chainId: number;
  readonly height: number;
  readonly connector: Transport.Connector;
}

const node = (
  height: number,
  options: {
    readonly chainId?: number;
    /** Where the node writes its height each time it is asked for it. */
    readonly journal?: Array<number>;
  } = {},
): Node => {
  const self: Node = {
    calls: [],
    fails: undefined,
    chainId: options.chainId ?? 1,
    height,
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) =>
          Effect.suspend(() => {
            self.calls.push(method);
            if (method !== "eth_chainId") options.journal?.push(height);
            const { fails } = self;
            if (fails !== undefined && (method !== "eth_chainId" || fails._tag !== "RpcError")) {
              return Effect.fail(fails);
            }
            return Effect.succeed(hex(method === "eth_chainId" ? self.chainId : self.height));
          }),
      }),
    ),
  };
  return self;
};

/** How many times each node was asked for the height: the checks of their chain are apart. */
const asked = (...nodes: ReadonlyArray<Node>) =>
  nodes.map((each) => each.calls.filter((method) => method === "eth_blockNumber").length);

/**
 * Runs a program over chain 1, reached with `connector`, whose chain was asked before. Nothing
 * is sent again: what is seen is what the merged transport does.
 */
const over =
  <R0>(connector: Transport.Connector<R0, any>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.andThen(Eth.chainId(), program).pipe(
      askedOnce,
      Effect.provide(Transport.layer(chain(1).pipe(connector))),
    );

const transportError = (reason: TransportError.Reason) =>
  new TransportError.TransportError({ reason, message: `The node failed: ${reason._tag}` });
const rpcError = (code: number, message = "the node said no") =>
  RpcError.fromWire({ code, message });

const down = transportError({ _tag: "Unreachable" });

/** The failures of a node: another one may answer. */
const ofTheNode: ReadonlyArray<readonly [name: string, error: Transport.Error]> = [
  ["Unreachable", down],
  ["ConnectionLost", transportError({ _tag: "ConnectionLost" })],
  ["an HTTP 503", transportError({ _tag: "HttpStatus", status: 503, body: "" })],
  ["an HTTP 429", transportError({ _tag: "HttpStatus", status: 429, body: "slow down" })],
  ["MalformedResponse", transportError({ _tag: "MalformedResponse", body: "<html>" })],
  ["MethodNotFound", rpcError(-32601)],
  ["MethodNotSupported", rpcError(-32004)],
  ["LimitExceeded", rpcError(-32005)],
  ["RateLimited", rpcError(-32011, "request limit reached")],
  ["Timeout", transportError({ _tag: "Timeout" })],
  [
    "an HTTP 403 with an error of JSON-RPC",
    RpcError.fromWire(
      { code: -32602, message: "Archive requests require a token" },
      { status: 403 },
    ),
  ],
  ["ResourceUnavailable", rpcError(-32002)],
  ["InternalError", rpcError(-32603)],
  ["ExecutionTimeout", rpcError(-32016)],
];

/** The answers to the call: another node gives the same. */
const theAnswer: ReadonlyArray<readonly [name: string, error: Transport.Error]> = [
  ["Unserializable", transportError({ _tag: "Unserializable" })],
  ["Closed", transportError({ _tag: "Closed" })],
  ["WrongChain", transportError({ _tag: "WrongChain", expected: 1, actual: 10 })],
  ["ExecutionReverted", rpcError(3, "execution reverted")],
  ["InvalidParams", rpcError(-32602)],
  ["InvalidInput", rpcError(-32000, "header not found")],
  ["TransactionRejected", rpcError(-32003)],
  ["NonceTooLow", rpcError(-38010)],
  ["UserRejectedRequest", rpcError(4001)],
  ["a code no standard defines", rpcError(-32099)],
];

describe("Transport.isNodeFailure", () => {
  it("is true of what another node may not fail with, and of nothing else", () => {
    for (const [name, error] of ofTheNode) assert.isTrue(Transport.isNodeFailure(error), name);
    for (const [name, error] of theAnswer) assert.isFalse(Transport.isNodeFailure(error), name);
    assert.strictEqual((theAnswer[3]![1] as RpcError.RpcError).reason._tag, "ExecutionReverted");
  });
});

describe("Transport.fallback", () => {
  it.effect("asks the first member, and no other while it answers", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.deepStrictEqual(asked(a, b), [2, 0]);
        // a member that is not used is not asked its chain either
        assert.deepStrictEqual(b.calls, []);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  for (const [name, error] of ofTheNode) {
    it.effect(`moves on to the next member when one fails with ${name}`, () =>
      Effect.gen(function* () {
        const [a, b] = [node(1), node(2)];
        yield* Effect.gen(function* () {
          a.fails = error;
          assert.strictEqual(yield* Eth.blockNumber(), 2n);
          assert.deepStrictEqual(asked(a, b), [1, 1]);
        }).pipe(over(Transport.fallback([a.connector, b.connector])));
      }),
    );
  }

  for (const [name, error] of theAnswer) {
    it.effect(`does not move on from ${name}: it is the answer`, () =>
      Effect.gen(function* () {
        const [a, b] = [node(1), node(2)];
        yield* Effect.gen(function* () {
          a.fails = error;
          assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), error);
          assert.deepStrictEqual(asked(a, b), [1, 0]);
          // and the member does not cool down: it is asked first the next time
          a.fails = undefined;
          assert.strictEqual(yield* Eth.blockNumber(), 1n);
        }).pipe(over(Transport.fallback([a.connector, b.connector])));
      }),
    );
  }

  it.effect("fails with the last failure when every member fails", () =>
    Effect.gen(function* () {
      const [a, b, c] = [node(1), node(2), node(3)];
      const last = rpcError(-32005, "the last one");
      yield* Effect.gen(function* () {
        a.fails = down;
        b.fails = rpcError(-32603);
        c.fails = last;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), last);
        assert.deepStrictEqual(asked(a, b, c), [1, 1, 1]);
      }).pipe(over(Transport.fallback([a.connector, b.connector, c.connector])));
    }),
  );

  it.effect("moves on when `while` says so, and only then", () =>
    Effect.gen(function* () {
      const reverted = rpcError(3, "execution reverted");
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = reverted;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(
        over(
          Transport.fallback([a.connector, b.connector], {
            while: (error) =>
              error._tag === "RpcError" && error.reason._tag === "ExecutionReverted",
          }),
        ),
      );
      const [c, d] = [node(3), node(4)];
      yield* Effect.gen(function* () {
        c.fails = down;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
        assert.deepStrictEqual(asked(c, d), [1, 0]);
      }).pipe(over(Transport.fallback([c.connector, d.connector], { while: () => false })));
    }),
  );
});

describe("signed bytes over several members", () => {
  const raw = "0x01";
  const gateway = rpcError(-32002, "request timed out");
  const poor = rpcError(-32000, "insufficient funds for transfer");
  const poorInternal = rpcError(-32603, "insufficient funds for transfer");
  const broken = transportError({ _tag: "HttpStatus", status: 502, body: "" });
  const busy = transportError({ _tag: "HttpStatus", status: 429, body: "" });
  const noRight = transportError({ _tag: "HttpStatus", status: 401, body: "" });
  const always = { while: () => true };
  /** What nobody knows, and the words of a lost connection, with the code of a refusal. */
  const unknown = rpcError(-32000, "a sentence nobody knows");
  const other = rpcError(-32010, "another one");
  const proxied = rpcError(-32000, "502 Bad Gateway");
  /** What `eth_sendRawTransactionSync` says of a transaction that waits in the pool. */
  const late = rpcError(4, "The transaction was added to the mempool but wasn't processed in 2s");

  /** A weighted list of members that weigh the same. */
  const evenly: typeof Transport.fallback = (members, options) =>
    Transport.weighted(
      [[members[0]!, 1], ...members.slice(1).map((member) => [member, 1] as const)],
      options,
    );

  /** What the bytes end with, when each member fails with one of these. */
  const sent = (
    errors: ReadonlyArray<Transport.Error | undefined>,
    merge: typeof Transport.fallback = Transport.fallback,
    options?: Transport.Retrying,
    method = "eth_sendRawTransaction",
  ) =>
    Effect.gen(function* () {
      const nodes = errors.map((_, index) => node(index + 1));
      return yield* Effect.gen(function* () {
        for (const [index, error] of errors.entries()) nodes[index]!.fails = error;
        const { request } = yield* Transport.Transport;
        return yield* Effect.result(request(method, [raw]));
      }).pipe(
        over(
          merge(
            [nodes[0]!.connector, ...nodes.slice(1).map(({ connector }) => connector)],
            options,
          ),
        ),
      );
    });

  for (const [name, errors, expected] of [
    ["too many requests, after a lost answer", [broken, busy], broken],
    ["a refusal, after a lost answer", [broken, poor], broken],
    ["a refusal, after a node that ran out of time", [gateway, poor], gateway],
    ["two refusals, after a lost answer", [broken, busy, poor], broken],
    ["a refusal with the code of an internal error", [gateway, poorInternal], gateway],
    ["a lost answer, after a refusal of that kind", [poorInternal, gateway], gateway],
    ["two lost answers", [broken, gateway], gateway],
    ["a refusal, after too many requests", [busy, poor], poor],
    ["a refusal, after a member without the method", [rpcError(-32601), poor], poor],
    ["a session that ended, after a lost answer", [broken, noRight], broken],
    ["a refusal, after a session that ended", [noRight, poor], poor],
    ["a refusal, after the words of a lost connection", [proxied, poor], proxied],
    ["a refusal, after words that nobody knows", [unknown, poor], unknown],
    ["words that nobody knows, after a refusal", [busy, unknown], unknown],
    ["words that nobody knows, after a lost answer", [broken, unknown], broken],
    ["a lost answer, after words that nobody knows", [unknown, broken], broken],
    ["words that nobody knows, twice", [unknown, other], unknown],
  ] as const) {
    it.effect(`${name}: ${expected.message}`, () =>
      Effect.gen(function* () {
        const outcome = yield* sent(errors);
        assert(outcome._tag === "Failure");
        assert.strictEqual(outcome.failure, expected);
      }),
    );
  }

  it.effect("a member that takes them is the answer, after any failure", () =>
    Effect.gen(function* () {
      for (const merge of [Transport.fallback, evenly]) {
        for (const errors of [
          [broken, busy, undefined],
          [unknown, proxied, undefined],
        ]) {
          const outcome = yield* sent(errors, merge);
          assert.deepStrictEqual(outcome._tag === "Success" && outcome.success, "0x3");
        }
      }
    }),
  );

  it.effect("words that nobody knows put no member after the others: it answers", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        a.fails = unknown;
        assert.strictEqual(yield* request("eth_sendRawTransaction", [raw]), "0x2");
        a.fails = undefined;
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("a `while` of your own says whether the next one is asked", () =>
    Effect.gen(function* () {
      const outcome = yield* sent([unknown, undefined], Transport.fallback, { while: () => false });
      assert.strictEqual(outcome._tag === "Failure" && outcome.failure, unknown);
    }),
  );

  it.effect("the code of a bundler says nothing of a transaction", () =>
    Effect.gen(function* () {
      const paymaster = rpcError(-32504, "no");
      const outcome = yield* sent([paymaster, poor]);
      assert.strictEqual(outcome._tag === "Failure" && outcome.failure, paymaster);
    }),
  );

  it.effect("an operation over two bundlers: the lost answer, and not the fee of the second", () =>
    Effect.gen(function* () {
      for (const fee of [rpcError(-32602, "maxFeePerGas is too low"), rpcError(-32500, "fee")]) {
        for (const errors of [
          [broken, fee],
          [fee, broken],
        ]) {
          const outcome = yield* sent(errors, Transport.fallback, always, "eth_sendUserOperation");
          assert.strictEqual(outcome._tag === "Failure" && outcome.failure, broken);
        }
      }
    }),
  );

  for (const [name, errors, expected] of [
    ["a refusal, after a lost answer", [broken, poor], broken],
    ["not mined in time, after a lost answer", [broken, late, poor], late],
    ["not mined in time: the next one is not asked", [late, undefined], late],
  ] as const) {
    it.effect(`the receipt in the same request: ${name}`, () =>
      Effect.gen(function* () {
        for (const options of [undefined, always]) {
          const method = "eth_sendRawTransactionSync";
          const outcome = yield* sent(errors, Transport.fallback, options, method);
          assert.strictEqual(outcome._tag === "Failure" && outcome.failure, expected);
        }
      }),
    );
  }

  it.effect("a `while` of your own changes nothing to it", () =>
    Effect.gen(function* () {
      const outcome = yield* sent([broken, poor, busy], Transport.fallback, always);
      assert.strictEqual(outcome._tag === "Failure" && outcome.failure, broken);
    }),
  );

  it.effect("what reads gives the last failure, as before", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = broken;
        b.fails = busy;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), busy);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );
});

describe("the cooldown of a member that failed", () => {
  it.effect("lasts 30 seconds: until then the member is asked after the others", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        // it is back, and nobody knows yet
        a.fails = undefined;
        yield* TestClock.adjust("29 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        assert.deepStrictEqual(asked(a, b), [1, 2]);
        yield* TestClock.adjust("1 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.deepStrictEqual(asked(a, b), [2, 2]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect.each([
    ["a word", "soon" as "1 second"],
    ["a number that is none", Number.NaN],
  ] as const)("is the 30 seconds when it cannot be read: %s", ([, cooldown]) =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        yield* Eth.blockNumber();
        a.fails = undefined;
        yield* TestClock.adjust("29 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        yield* TestClock.adjust("1 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([a.connector, b.connector], { cooldown })));
    }),
  );

  it.effect("is as long as `cooldown` says", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        yield* Eth.blockNumber();
        a.fails = undefined;
        yield* TestClock.adjust("59 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        yield* TestClock.adjust("1 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([a.connector, b.connector], { cooldown: "1 minute" })));
    }),
  );

  it.effect.each(ways)("is as long when the clock of the machine is set %s", ([, by]) =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      const date = yield* dateSet;
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        a.fails = undefined;
        yield* date.by(by);
        yield* TestClock.adjust("29 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        yield* TestClock.adjust("1 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([a.connector, b.connector])), date.provide);
    }),
  );

  it.effect("of 0 never puts a member after the others", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        // asked first each time
        assert.deepStrictEqual(asked(a, b), [2, 2]);
        a.fails = undefined;
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([a.connector, b.connector], { cooldown: 0 })));
    }),
  );

  it.effect("ends when the member answers", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        yield* Eth.blockNumber();
        // the other fails too: the one cooling down is asked, and answers
        a.fails = undefined;
        b.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.deepStrictEqual(asked(a, b), [2, 2]);
        // it cools down no more, and the other one does
        b.fails = undefined;
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.deepStrictEqual(asked(a, b), [3, 2]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("is not for a member that lacks the method: the reads stay with it", () =>
    Effect.gen(function* () {
      for (const error of [rpcError(-32601), rpcError(-32004)]) {
        for (const merged of [
          Transport.fallback,
          ([a, b]: readonly [Transport.Connector, Transport.Connector]) =>
            Transport.weighted([
              [a, 1],
              [b, 1],
            ]),
        ]) {
          const [a, b] = [node(1), node(2)];
          yield* Effect.gen(function* () {
            a.fails = error;
            assert.strictEqual(yield* Eth.blockNumber(), 2n);
            // what it lacks is one method: it has the others
            a.fails = undefined;
            assert.strictEqual(yield* Eth.blockNumber(), 1n);
            assert.deepStrictEqual(asked(a, b), [2, 1]);
          }).pipe(over(merged([a.connector, b.connector])), drawing(0));
        }
      }
    }),
  );

  it.effect("skips nobody when every member cools down: they are asked in order", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      const busy = rpcError(-32005);
      yield* Effect.gen(function* () {
        a.fails = busy;
        b.fails = busy;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), busy);
        assert.deepStrictEqual(asked(a, b), [1, 1]);
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), busy);
        assert.deepStrictEqual(asked(a, b), [2, 2]);
        b.fails = undefined;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        assert.deepStrictEqual(asked(a, b), [3, 3]);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );
});

describe("what goes to another member after one failed", () => {
  const asking = (method: string) =>
    Transport.Transport.use((transport) => transport.request(method, []));
  const unsent = transportError({ _tag: "Unreachable", unsent: true });
  const mayHaveIt = [
    ["Timeout", transportError({ _tag: "Timeout" })],
    ["ConnectionLost", transportError({ _tag: "ConnectionLost" })],
    ["an Unreachable of HTTP", down],
    ["an HTTP 502", transportError({ _tag: "HttpStatus", status: 502, body: "" })],
    ["an internal error", rpcError(-32603)],
  ] as const;
  const hasItNot = [
    ["a rate limit", rpcError(429, "slow down")],
    ["an HTTP 429", transportError({ _tag: "HttpStatus", status: 429, body: "" })],
    ["an HTTP 401", transportError({ _tag: "HttpStatus", status: 401, body: "" })],
    ["an HTTP 403", transportError({ _tag: "HttpStatus", status: 403, body: "" })],
    ["a socket with no connection", unsent],
    ["a method it does not have", rpcError(-32601)],
  ] as const;
  const forOne = [
    "eth_sendTransaction",
    "eth_signTransaction",
    "personal_sign",
    "wallet_sendCalls",
    "eth_sendBundle",
    "acme_order",
  ];
  const forAny = ["eth_blockNumber", "eth_sendRawTransaction", "eth_sendRawTransactionSync"];

  for (const kind of ["fallback", "weighted"] as const) {
    const both = (a: Node, b: Node) =>
      kind === "fallback"
        ? Transport.fallback([a.connector, b.connector])
        : Transport.weighted([
            [a.connector, 1],
            [b.connector, 0],
          ]);

    it.effect.each(mayHaveIt)(`${kind}: after %s, only what is the same on both`, ([, error]) =>
      Effect.gen(function* () {
        for (const method of [...forOne, ...forAny]) {
          const [a, b] = [node(1), node(2)];
          const result = yield* Effect.gen(function* () {
            // its chain is known by now
            a.fails = error;
            return yield* Effect.result(asking(method));
          }).pipe(over(both(a, b)));
          const goesOn = forAny.includes(method);
          assert.strictEqual(b.calls.includes(method), goesOn, method);
          assert.deepStrictEqual(result, goesOn ? Result.succeed("0x2") : Result.fail(error));
          assert.lengthOf(
            a.calls.filter((called) => called === method),
            1,
          );
        }
      }),
    );

    it.effect.each(hasItNot)(`${kind}: after %s, anything`, ([, error]) =>
      Effect.gen(function* () {
        for (const method of [...forOne, ...forAny]) {
          const [a, b] = [node(1), node(2)];
          yield* Effect.gen(function* () {
            a.fails = error;
            assert.strictEqual(yield* asking(method), "0x2", method);
          }).pipe(over(both(a, b)));
        }
      }),
    );
  }

  it.effect("a socket that lost its connection was sent nothing: the next one is", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), node(2)];
      yield* Effect.gen(function* () {
        a.lose();
        yield* TestClock.adjust("1 second");
        const error = yield* Effect.flip(asking("eth_sendTransaction"));
        assert.deepStrictEqual(reasonOf(error), { _tag: "Unreachable", unsent: true });
      }).pipe(over(a.connector));
      const c = pusher("c");
      yield* Effect.gen(function* () {
        c.lose();
        yield* TestClock.adjust("1 second");
        assert.strictEqual(yield* asking("eth_sendTransaction"), "0x2");
        assert.lengthOf(c.sent("eth_sendTransaction"), 0);
      }).pipe(over(Transport.fallback([c.connector, b.connector])));
    }),
  );

  it.effect("a member that could not say its chain was sent nothing: the next one is", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      a.fails = down;
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* asking("eth_sendTransaction"), "0x2");
        assert.notInclude(a.calls, "eth_sendTransaction");
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect(
    "a silent member is not asked again when the others failed: one round, and not four",
    () =>
      Effect.gen(function* () {
        const late = transportError({ _tag: "Timeout" });
        for (const other of [down, rpcError(429, "slow down")]) {
          const [a, b] = [node(1), node(2)];
          for (const members of [
            [a, b],
            [b, a],
          ] as const) {
            a.fails = late;
            b.fails = other;
            const reading = yield* Eth.blockNumber().pipe(
              Effect.flip,
              Effect.provide(
                Transport.bare(
                  chain(1).pipe(Transport.fallback([members[0].connector, members[1].connector])),
                ),
              ),
              Effect.forkChild,
            );
            yield* TestClock.adjust("1 minute");
            assert.strictEqual(yield* Fiber.join(reading), late);
          }
          // a round for each order
          assert.deepStrictEqual(asked(a), [2]);
        }
      }),
  );
});

describe("the chain of each member", () => {
  it.effect("is asked before its first use, once", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        // the chain of the transport was asked: that was the check of the first member
        assert.deepStrictEqual([a.calls, b.calls], [["eth_chainId"], []]);
        yield* Effect.all([Eth.blockNumber(), Eth.blockNumber()], { concurrency: "unbounded" });
        assert.deepStrictEqual(a.calls, ["eth_chainId", "eth_blockNumber", "eth_blockNumber"]);
        a.fails = down;
        yield* Effect.all([Eth.blockNumber(), Eth.blockNumber()], { concurrency: "unbounded" });
        yield* Eth.blockNumber();
        assert.deepStrictEqual(b.calls.slice(0, 2), ["eth_chainId", "eth_blockNumber"]);
        assert.strictEqual(b.calls.filter((method) => method === "eth_chainId").length, 1);
        // the chain of the merged transport is the one it was given for: nobody asks
        assert.strictEqual(yield* Transport.chainId, 1);
        assert.strictEqual(a.calls.filter((method) => method === "eth_chainId").length, 1);
      }).pipe(over(Transport.fallback([a.connector, b.connector])));
    }),
  );

  it.effect("fails every request when the first member is on another one", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1, { chainId: 8453 }), node(2)];
      const error = yield* Eth.blockNumber().pipe(
        over(Transport.fallback([a.connector, b.connector])),
        Effect.flip,
      );
      assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 8453 });
      assert.strictEqual(
        error.message,
        "The transport custom given for Chain 1 (chain 1) is on chain 8453",
      );
      // it is not moved on from: the other member was not asked
      assert.deepStrictEqual(a.calls, ["eth_chainId", "eth_chainId", "eth_blockNumber"]);
      assert.deepStrictEqual(b.calls, []);
    }),
  );

  it.effect("fails the requests that reach a later member on another chain", () =>
    Effect.gen(function* () {
      const [a, b, c] = [node(1), node(2, { chainId: 10 }), node(3)];
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        a.fails = down;
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.deepStrictEqual(reasonOf(error), { _tag: "WrongChain", expected: 1, actual: 10 });
        assert.strictEqual(
          error.message,
          "The transport custom given for Chain 1 (chain 1) is on chain 10",
        );
        // what was read of the wrong chain was not given, and nobody was asked in its place
        assert.deepStrictEqual([b.calls, c.calls], [["eth_chainId", "eth_blockNumber"], []]);
        // the next request asks again, and fails the same way, whatever `while` says
        yield* TestClock.adjust("1 minute");
        assert.strictEqual((yield* Effect.flip(Eth.blockNumber())).message, error.message);
        assert.deepStrictEqual(asked(b, c), [2, 0]);
        // and when the node is on the right chain by then, it is used
        b.chainId = 1;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(
        over(Transport.fallback([a.connector, b.connector, c.connector], { while: () => true })),
      );
    }),
  );

  it.effect("is asked again of a member that was not reached", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2, { chainId: 10 })];
      yield* Effect.gen(function* () {
        a.fails = down;
        b.fails = down;
        // it could not say its chain: its failure is the one of a node
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
        assert.deepStrictEqual(b.calls, ["eth_chainId", "eth_blockNumber"]);
        b.fails = undefined;
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.strictEqual(
          error.message,
          "The transport custom given for Chain 1 (chain 1) is on chain 10",
        );
        assert.strictEqual(b.calls.filter((method) => method === "eth_chainId").length, 2);
      }).pipe(over(Transport.fallback([a.connector, b.connector], { cooldown: 0 })));
    }),
  );

  it.effect("does not refuse a member that cannot say its chain", () =>
    Effect.gen(function* () {
      const relay = Transport.fromLayer(
        Layer.succeed(Transport.Transport)({
          request: (method) =>
            method === "eth_chainId" ? Effect.fail(rpcError(-32601)) : Effect.succeed("0x9"),
        }),
      );
      const a = node(1);
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 9n);
      }).pipe(over(Transport.fallback([a.connector, relay])));
    }),
  );
});

/** A source of random numbers that gives `values`, in order, then the last one again. */
const drawing = (...values: ReadonlyArray<number>) => {
  let at = 0;
  const next = () => values[Math.min(at++, values.length - 1)]!;
  return Effect.provideService(Random.Random, {
    nextDoubleUnsafe: next,
    nextIntUnsafe: () => Math.floor(next() * Number.MAX_SAFE_INTEGER),
  });
};

describe("Transport.weighted", () => {
  it.effect("draws a member for each request, as often as its weight says", () =>
    Effect.gen(function* () {
      const [a, b, c] = [node(1), node(2), node(3)];
      const draws = 4000;
      yield* Effect.gen(function* () {
        const heights = yield* Effect.forEach(Array.from({ length: draws }), () =>
          Eth.blockNumber(),
        );
        const share = (height: bigint) => heights.filter((each) => each === height).length / draws;
        // 6, 3 and 1 in 10, within what 4000 draws leave to chance
        assert.closeTo(share(1n), 0.6, 0.03);
        assert.closeTo(share(2n), 0.3, 0.03);
        assert.closeTo(share(3n), 0.1, 0.02);
        return heights;
      }).pipe(
        over(
          Transport.weighted([
            [a.connector, 6],
            [b.connector, 3],
            [c.connector, 1],
          ]),
        ),
        Random.withSeed("ethect"),
      );
    }),
  );

  it.effect("draws the same members again from the same seed", () =>
    Effect.gen(function* () {
      const drawn = () => {
        const [a, b] = [node(1), node(2)];
        return Effect.forEach(Array.from({ length: 50 }), () => Eth.blockNumber()).pipe(
          over(
            Transport.weighted([
              [a.connector, 1],
              [b.connector, 1],
            ]),
          ),
          Random.withSeed("the same"),
        );
      };
      const first = yield* drawn();
      assert.deepStrictEqual(yield* drawn(), first);
      assert.includeMembers(first, [1n, 2n]);
    }),
  );

  it.effect("splits what is drawn where the weights say", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      const heights = yield* Effect.forEach(Array.from({ length: 4 }), () =>
        Eth.blockNumber(),
      ).pipe(
        over(
          Transport.weighted([
            [a.connector, 3],
            [b.connector, 1],
          ]),
        ),
        // the first draw is the check of the chain
        drawing(0, 0, 0.7499, 0.75, 0.9999),
      );
      assert.deepStrictEqual(heights, [1n, 1n, 2n, 2n]);
    }),
  );

  it.effect("a weight that is no positive number is never drawn", () =>
    Effect.gen(function* () {
      for (const none of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const [a, b, c] = [node(1), node(2), node(3)];
        const heights = yield* Effect.forEach(Array.from({ length: 3 }), () =>
          Eth.blockNumber(),
        ).pipe(
          over(
            Transport.weighted([
              [a.connector, none],
              [b.connector, 1],
              [c.connector, none],
            ]),
          ),
          // one, as if the sum were rounded up: still nobody that weighs nothing
          drawing(0, 0, 0.9999, 1),
        );
        assert.deepStrictEqual(heights, [2n, 2n, 2n]);
      }
    }),
  );

  it.effect("asks in the order of the list when nobody weighs anything", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        a.fails = rpcError(-32005);
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(
        over(
          Transport.weighted([
            [a.connector, 0],
            [b.connector, 0],
          ]),
        ),
        drawing(0.9999),
      );
    }),
  );

  it.effect("asks the others in the order of the list when the one drawn fails", () =>
    Effect.gen(function* () {
      const journal: Array<number> = [];
      const [a, b, c] = [node(1, { journal }), node(2, { journal }), node(3, { journal })];
      const busy = rpcError(-32005);
      yield* Effect.gen(function* () {
        c.fails = busy;
        a.fails = busy;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        // the one drawn, then the list from its start
        assert.deepStrictEqual(journal, [3, 1, 2]);
      }).pipe(
        over(
          Transport.weighted([
            [a.connector, 1],
            [b.connector, 1],
            [c.connector, 1],
          ]),
        ),
        // every draw is the third member: the check of the chain, then the request
        drawing(0.99),
      );
    }),
  );

  it.effect("does not draw a member that cools down", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        a.fails = undefined;
        // the draw would be the first member: it is not among those drawn
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        assert.deepStrictEqual(asked(a, b), [1, 2]);
        yield* TestClock.adjust("30 seconds");
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(
        over(
          Transport.weighted([
            [a.connector, 1],
            [b.connector, 1],
          ]),
        ),
        drawing(0),
      );
    }),
  );

  it.effect("never draws a weight of zero: such a member is only asked after a failure", () =>
    Effect.gen(function* () {
      const [a, backup] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        const heights = yield* Effect.forEach(Array.from({ length: 200 }), () => Eth.blockNumber());
        assert.deepStrictEqual(new Set(heights), new Set([1n]));
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(
        over(
          Transport.weighted([
            [a.connector, 1],
            [backup.connector, 0],
          ]),
        ),
        Random.withSeed("zero"),
      );
    }),
  );
});

describe("Transport.routed", () => {
  it.effect("sends each request where the function says", () =>
    Effect.gen(function* () {
      const [main, protect] = [node(1), node(2)];
      const routed = Transport.routed([main.connector, protect.connector], (request, [a, b]) =>
        request.method === "eth_gasPrice" ? b.request(request) : a.request(request),
      );
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        assert.strictEqual(yield* Eth.gasPrice(), 2n);
        assert.deepStrictEqual(main.calls, ["eth_chainId", "eth_blockNumber"]);
        // each member is checked against the chain before its first use
        assert.deepStrictEqual(protect.calls, ["eth_chainId", "eth_gasPrice"]);
      }).pipe(over(routed));
    }),
  );

  it.effect("does nothing by itself for a member that fails", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
        // asked once, and nobody in its place
        assert.deepStrictEqual(asked(a, b), [1, 0]);
      }).pipe(
        over(
          Transport.routed([a.connector, b.connector], (request, [first]) =>
            first.request(request),
          ),
        ),
      );
    }),
  );

  it.effect("is what a strategy of your own is written with: the first to answer", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      const race = Transport.routed([a.connector, b.connector], (request, members) =>
        Effect.raceAll(members.map((member) => member.request(request))),
      );
      yield* Effect.gen(function* () {
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(over(race));
    }),
  );

  it.effect("gives each member its place and the name of where it goes, never a secret", () =>
    Effect.gen(function* () {
      const seen: Array<readonly [number, string]> = [];
      const key = "8a1f0c5e77aa4c0d9b3e";
      const server = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(MockHttp.result(body, body.method === "eth_chainId" ? "0x1" : "0x7")),
        ),
      );
      const listed = Transport.routed(
        [
          Transport.http("https://node.example/v1/path"),
          Transport.http(Redacted.make(`https://${key}.provider.example/${key}`)),
          Transport.http(Redacted.make(`https://provider.example/${key}`, { label: "backup" })),
          Transport.fromLayer(
            Layer.succeed(Transport.Transport)({ request: () => Effect.succeed("0x1") }),
          ),
          Transport.fallback([
            Transport.http("https://a.example"),
            Transport.http(Redacted.make(`https://b.example/${key}`)),
          ]),
        ],
        (request, members) => {
          if (seen.length === 0)
            seen.push(...members.map(({ index, name }) => [index, name] as const));
          return members[0].request(request);
        },
      );
      assert.strictEqual(
        yield* Eth.blockNumber().pipe(over(listed), Effect.provide(server.layer)),
        7n,
      );
      assert.deepStrictEqual(seen, [
        [0, "node.example"],
        [1, "<redacted>"],
        [2, "<redacted:backup>"],
        [3, "custom"],
        [4, "fallback(a.example, <redacted>)"],
      ]);
    }),
  );

  it.effect("names a member on another chain without its secret URL", () =>
    Effect.gen(function* () {
      const key = "8a1f0c5e77aa4c0d9b3e";
      const a = node(1);
      // the second member is a node of another chain, behind a URL that holds a key
      const server = MockHttp.make((body) =>
        Effect.succeed(MockHttp.json(MockHttp.result(body, "0xa"))),
      );
      const error = yield* Effect.gen(function* () {
        a.fails = down;
        return yield* Effect.flip(Eth.blockNumber());
      }).pipe(
        over(
          Transport.fallback([
            a.connector,
            Transport.http(Redacted.make(`https://provider.example/${key}`, { label: "backup" })),
          ]),
        ),
        Effect.provide(server.layer),
      );
      assert.strictEqual(
        error.message,
        "The transport <redacted:backup> given for Chain 1 (chain 1) is on chain 10",
      );
      assert.notInclude(JSON.stringify(error), key);
    }),
  );
});

describe("a list with no member, as one read from a configuration may be", () => {
  // `[]` as it is written does not compile here. What a program computes does.
  const none: ReadonlyArray<Transport.Connector> = [];
  const empty = [
    ["fallback", Transport.fallback(none)],
    ["weighted", Transport.weighted(none.map((connector) => [connector, 1] as const))],
  ] as const;

  for (const [kind, connector] of empty) {
    it.effect(`${kind}: each request says so, and nothing was sent`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.deepStrictEqual(reasonOf(error), { _tag: "Unreachable", unsent: true });
        assert.include(error.message, "no transport to ask");
      }).pipe(askedOnce, Effect.provide(Transport.layer(chain(1).pipe(connector)))),
    );

    it.effect(`${kind}: as a member of another one, the next is asked`, () =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
      }).pipe(over(Transport.fallback([connector, node(1).connector]))),
    );
  }
});

describe("a merged transport in another", () => {
  it.effect("is a member like any other: its failure moves on to the next", () =>
    Effect.gen(function* () {
      const [a, b, c] = [node(1), node(2), node(3)];
      const nested = Transport.fallback([
        Transport.weighted([
          [a.connector, 1],
          [b.connector, 1],
        ]),
        c.connector,
      ]);
      yield* Effect.gen(function* () {
        assert.include([1n, 2n], yield* Eth.blockNumber());
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
        b.fails = down;
        // both paid nodes failed: the weighted one failed as a whole
        assert.strictEqual(yield* Eth.blockNumber(), 3n);
        assert.deepStrictEqual(asked(c), [1]);
      }).pipe(over(nested), drawing(0));
    }),
  );

  it.effect("checks the chain of its own members: one on another chain is not moved on from", () =>
    Effect.gen(function* () {
      const [a, wrong, c] = [node(1), node(2, { chainId: 5 }), node(3)];
      const nested = Transport.fallback([
        Transport.fallback([a.connector, wrong.connector]),
        c.connector,
      ]);
      yield* Effect.gen(function* () {
        a.fails = down;
        const error = yield* Effect.flip(Eth.blockNumber());
        assert.strictEqual(
          error.message,
          "The transport custom given for Chain 1 (chain 1) is on chain 5",
        );
        assert.deepStrictEqual(asked(c), [0]);
      }).pipe(over(nested));
    }),
  );
});
