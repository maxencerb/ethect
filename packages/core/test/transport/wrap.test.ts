import { assert, describe, it } from "@effect/vitest";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Scope,
  Semaphore,
  Stream,
} from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import { TestClock } from "effect/testing";
import { flow } from "effect/Function";
import { Address, Call, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { callsOf } from "../call/aggregates.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { reads } from "../call/reads.ts";
import { askedOnce } from "../harness/askedOnce.ts";
import { chain, multicall3 } from "../harness/chains.ts";
import { marker, written } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { canPush, pusher, repeating, until, watching } from "../harness/pushers.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** A node of a test, on chain 1. It answers every call but `eth_chainId` with its height. */
interface Node {
  /** The requests it was sent, in order. */
  readonly calls: Array<Transport.Request>;
  /** What it fails with from now on. */
  fails: Transport.Error | undefined;
  readonly connector: Transport.Connector;
}

const node = (height: number): Node => {
  const self: Node = {
    calls: [],
    fails: undefined,
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method, params) =>
          Effect.suspend(() => {
            self.calls.push({ method, params });
            if (self.fails !== undefined) return Effect.fail(self.fails);
            return Effect.succeed(hex(method === "eth_chainId" ? 1 : height));
          }),
      }),
    ),
  };
  return self;
};

/** The methods a node was sent, in order. */
const methods = (of: { readonly calls: ReadonlyArray<Transport.Request> }) =>
  of.calls.map((request) => request.method);

/**
 * The HTTP nodes of a test, told apart by their host: each answers `eth_chainId` with chain 1,
 * and every other call with what `answer` gives for its host. An `HttpStatus` is how one fails.
 */
const web = (answer: (host: string, method: string) => string | { readonly status: number }) => {
  /** Who was asked what, in order. */
  const asked: Array<string> = [];
  const layer = MockFetch.make((request) =>
    Effect.sync(() => {
      const body = JSON.parse(request.body);
      const { host } = new URL(request.url);
      asked.push(`${host} ${body.method}`);
      const answered = answer(host, body.method);
      return typeof answered === "string"
        ? MockHttp.json(MockHttp.result(body, body.method === "eth_chainId" ? "0x1" : answered))
        : new Response("", answered);
    }),
  );
  return { asked, layer };
};

/**
 * Runs a program over chain 1, as `wrapped` gives it, whose chain was asked before. Nothing is
 * sent again: what is seen is what the wrap does.
 */
const over =
  <R0, Provided>(wrapped: Transport.Connected<R0, Provided>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.andThen(Eth.chainId(), program).pipe(
      askedOnce,
      Effect.provide(Transport.layer(wrapped)),
    );

const reverted = RpcError.fromWire({ code: 3, message: "execution reverted" });
const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node cannot be reached",
});

/** A wrap that writes down what it is asked, under a name. */
const noting = (name: string, seen: Array<string>) =>
  Transport.wrap({
    request: (request, next) =>
      Effect.suspend(() => {
        seen.push(`${name} ${request.method}`);
        return next(request);
      }),
  });

describe("Transport.wrap", () => {
  it.effect("is told each request, its chain and the name of its transport", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<unknown> = [];
      const told = Transport.wrap({
        request: (request, next, self) =>
          Effect.suspend(() => {
            seen.push([request, self.chain.id, self.transport, self.model]);
            return next(request);
          }),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
        assert.strictEqual(yield* Eth.getBalance(Address.zero, "latest"), 7n);
      }).pipe(over(chain(1).pipe(a.connector, told)));
      assert.deepStrictEqual(seen, [
        // the check of the chain is a request like another
        [{ method: "eth_chainId", params: [] }, 1, "custom", undefined],
        [{ method: "eth_blockNumber", params: [] }, 1, "custom", undefined],
        [{ method: "eth_getBalance", params: [Address.zero, "latest"] }, 1, "custom", undefined],
      ]);
      // and each was sent on as it was
      assert.deepStrictEqual(a.calls, [
        { method: "eth_chainId", params: [] },
        { method: "eth_blockNumber", params: [] },
        { method: "eth_getBalance", params: [Address.zero, "latest"] },
      ]);
    }),
  );

  it.effect("is told the name of a transport of ethect that a layer of your own holds", () =>
    Effect.gen(function* () {
      const names: Array<string> = [];
      const told = Transport.wrap({
        init: ({ transport }) => Effect.sync(() => void names.push(transport)),
        request: (request, next) => next(request),
      });
      const http = chain(1).pipe(Transport.http("https://a.example/v1/key"));
      const { layer: client } = web(() => "0x1");
      /** A layer that has its client: nothing is left to give. */
      const mine = (layer: Layer.Layer<Transport.Transport, unknown, HttpClient.HttpClient>) =>
        Transport.fromLayer(layer.pipe(Layer.provide(client), Layer.orDie));
      const members = [mine(Transport.bare(http)), mine(Transport.layer(http)), node(7).connector];
      for (const member of members) {
        yield* Effect.provide(Effect.void, Transport.layer(chain(1).pipe(member, told)));
      }
      assert.deepStrictEqual(names, ["a.example", "a.example", "custom"]);
    }),
  );

  it.effect("sends a request on changed", () =>
    Effect.gen(function* () {
      const a = node(7);
      const privately = Transport.wrap({
        request: (request, next) =>
          request.method === "eth_sendRawTransaction" && Array.isArray(request.params)
            ? next({ method: "eth_sendPrivateTransaction", params: [{ tx: request.params[0] }] })
            : next(request),
      });
      yield* Effect.gen(function* () {
        const { request } = yield* Transport.Transport;
        assert.strictEqual(yield* request("eth_sendRawTransaction", ["0x02aa"]), "0x7");
        assert.strictEqual(yield* request("eth_blockNumber", []), "0x7");
      }).pipe(over(chain(1).pipe(a.connector, privately)));
      assert.deepStrictEqual(a.calls.slice(1), [
        { method: "eth_sendPrivateTransaction", params: [{ tx: "0x02aa" }] },
        { method: "eth_blockNumber", params: [] },
      ]);
    }),
  );

  it.effect("answers a request itself: the node is not asked", () =>
    Effect.gen(function* () {
      const a = node(7);
      const fixed = Transport.wrap({
        request: (request, next) =>
          request.method === "eth_blockNumber" ? Effect.succeed("0x2a") : next(request),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 42n);
        assert.strictEqual(yield* Eth.gasPrice(), 7n);
      }).pipe(over(chain(1).pipe(a.connector, fixed)));
      assert.deepStrictEqual(methods(a), ["eth_chainId", "eth_gasPrice"]);
    }),
  );

  it.effect("remembers an answer, with a model: the node is asked once", () =>
    Effect.gen(function* () {
      const a = node(7);
      const once = Transport.wrap({
        init: () => Ref.make(Option.none<unknown>()),
        request: (request, next, { model: known }) =>
          request.method !== "eth_gasPrice"
            ? next(request)
            : Ref.get(known).pipe(
                Effect.flatMap(
                  Option.match({
                    onSome: (answer) => Effect.succeed(answer),
                    onNone: () =>
                      Effect.tap(next(request), (answer) => Ref.set(known, Option.some(answer))),
                  }),
                ),
              ),
      });
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Effect.all([Eth.gasPrice(), Eth.gasPrice()]), [7n, 7n]);
      }).pipe(over(chain(1).pipe(a.connector, once)));
      assert.deepStrictEqual(methods(a), ["eth_chainId", "eth_gasPrice"]);
    }),
  );

  it.effect("sees the answer of a request, and its failure, and changes neither", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<string> = [];
      const tapped = Transport.wrap({
        request: (request, next) =>
          next(request).pipe(
            Effect.tap((answer) =>
              Effect.sync(() => seen.push(`${request.method} ${String(answer)}`)),
            ),
            Effect.tapError((error) =>
              Effect.sync(() => seen.push(`${request.method} ${error._tag}`)),
            ),
          ),
      });
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
        a.fails = reverted;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), reverted);
        a.fails = down;
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
      }).pipe(over(chain(1).pipe(a.connector, tapped)));
      assert.deepStrictEqual(seen, [
        "eth_chainId 0x1",
        "eth_blockNumber 0x7",
        "eth_blockNumber RpcError",
        "eth_blockNumber TransportError",
      ]);
    }),
  );

  it.effect("is asked in the order of the pipe: the last one sees a request first", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<string> = [];
      yield* Eth.blockNumber().pipe(
        over(chain(1).pipe(a.connector, noting("inner", seen), noting("outer", seen))),
      );
      assert.deepStrictEqual(seen.slice(2), ["outer eth_blockNumber", "inner eth_blockNumber"]);
    }),
  );

  it.effect("wraps the public node of a chain, as any other", () =>
    Effect.gen(function* () {
      const nodes = web(() => "0x9");
      const wheres: Array<string> = [];
      const told = Transport.wrap({
        request: (request, next, { transport }) =>
          Effect.suspend(() => {
            wheres.push(`${transport} ${request.method}`);
            return next(request);
          }),
      });
      const mine = chain(1, {
        rpc: { http: ["https://public.example/v1", "https://other.example"] },
      });
      assert.strictEqual(
        yield* Eth.blockNumber().pipe(
          Effect.provide(Transport.layer(mine.pipe(Transport.publicNode, told))),
          Effect.provide(nodes.layer),
        ),
        9n,
      );
      // the first one, named by its host
      assert.deepStrictEqual(wheres, [
        "public.example eth_chainId",
        "public.example eth_blockNumber",
      ]);
      assert.deepStrictEqual(nodes.asked, [
        "public.example eth_chainId",
        "public.example eth_blockNumber",
      ]);
    }),
  );

  it.effect("leaves a chain with no node as it is: its layer says so when it is used", () =>
    Effect.gen(function* () {
      const seen: Array<string> = [];
      const nodes = web(() => "0x9");
      const alone = yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.layer(chain(5).pipe(Transport.publicNode))),
        Effect.provide(nodes.layer),
        Effect.flip,
      );
      const wrapped = yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.layer(chain(5).pipe(Transport.publicNode, noting("wrap", seen)))),
        Effect.provide(nodes.layer),
        Effect.flip,
      );
      assert.strictEqual(wrapped._tag, "TransportUnknownChain");
      assert.deepStrictEqual(wrapped, alone);
      // and under Transport.chains, where it is said when the chain is used
      const listed = yield* Eth.blockNumber().pipe(
        Transport.on(5),
        Effect.provide(
          Transport.chains([chain(5).pipe(Transport.publicNode, noting("wrap", seen))]),
        ),
        Effect.provide(nodes.layer),
        Effect.flip,
      );
      assert.deepStrictEqual(listed, alone);
      assert.deepStrictEqual([seen, nodes.asked], [[], []]);
    }),
  );

  it.effect("is a transport like the one it wraps: a member of a fallback", () =>
    Effect.gen(function* () {
      const [a, b] = [node(1), node(2)];
      const seen: Array<string> = [];
      const first = flow(a.connector, noting("a", seen));
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        a.fails = down;
        assert.strictEqual(yield* Eth.blockNumber(), 2n);
      }).pipe(over(chain(1).pipe(Transport.fallback([first, b.connector]), noting("all", seen))));
      assert.deepStrictEqual(seen, [
        // around the fallback: each request of the program, once
        "all eth_chainId",
        // around a member: what that node is asked
        "a eth_chainId",
        "all eth_blockNumber",
        "a eth_blockNumber",
        "all eth_blockNumber",
        "a eth_blockNumber",
      ]);
      assert.deepStrictEqual(methods(b), ["eth_chainId", "eth_blockNumber"]);
    }),
  );

  it.effect("refuses a node on another chain, as the transport it wraps is refused", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<string> = [];
      const error = yield* Eth.blockNumber().pipe(
        over(chain(10).pipe(a.connector, noting("wrap", seen))),
        Effect.flip,
      );
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(
        error.message,
        "The transport custom given for Chain 10 (chain 10) is on chain 1",
      );
      const asked = ["wrap eth_chainId", "wrap eth_chainId", "wrap eth_blockNumber"];
      assert.deepStrictEqual(seen, asked);
    }),
  );

  it.effect("asks nothing of its own: a node that was not reached is asked nothing more", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<string> = [];
      // the node is away for the first request, and back for the second
      a.fails = down;
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Effect.flip(Eth.blockNumber()), down);
        // the question is asked as often as by default
        yield* TestClock.adjust("5 seconds");
        assert.lengthOf(methods(a), 5);
        a.fails = undefined;
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
      }).pipe(
        askedOnce,
        Effect.provide(Transport.layer(chain(1).pipe(a.connector, noting("wrap", seen)))),
      );
      // each time the check of the chain, and the request beside it: as without the wrap
      assert.deepStrictEqual(methods(a).slice(0, 2), ["eth_chainId", "eth_blockNumber"]);
      assert.deepStrictEqual(methods(a).slice(5), ["eth_chainId", "eth_blockNumber"]);
      assert.deepStrictEqual(
        seen,
        methods(a).map((method) => `wrap ${method}`),
      );
    }),
  );
});

class Audit extends Context.Service<
  Audit,
  { readonly note: (line: string) => Effect.Effect<void> }
>()("test/wrap/Audit") {}

class Budget extends Context.Service<Budget, { readonly permits: number }>()("test/wrap/Budget") {}

describe("the model of a wrap", () => {
  /** A wrap that counts the requests of each transport it is on, and says where each is. */
  const counting = () => {
    const made: Array<{ readonly where: string; readonly count: Ref.Ref<number> }> = [];
    const counted = Transport.wrap({
      // `init` is told where it is: the chain, and the name of the transport
      init: ({ chain, transport }) =>
        Effect.map(Ref.make(0), (count) => {
          made.push({ where: `${chain.id} ${transport}`, count });
          return count;
        }),
      request: (request, next, { model: count }) =>
        Effect.andThen(
          Ref.update(count, (n) => n + 1),
          next(request),
        ),
    });
    const counts = Effect.forEach(made, ({ where, count }) =>
      Effect.map(Ref.get(count), (n) => `${where}: ${n}`),
    );
    return { made, counted, counts: Effect.suspend(() => counts) };
  };

  it.effect("is made by `init` once, when the layer is built, and told to every request", () =>
    Effect.gen(function* () {
      const a = node(7);
      const { made, counted, counts } = counting();
      const wrapped = chain(1).pipe(a.connector, counted);
      // a wrap is a description: nothing is made until a layer is built
      assert.strictEqual(made.length, 0);
      yield* Effect.gen(function* () {
        assert.strictEqual(made.length, 1);
        yield* Effect.all([Eth.blockNumber(), Eth.blockNumber(), Eth.gasPrice()]);
        assert.deepStrictEqual(yield* counts, ["1 custom: 4"]);
      }).pipe(over(wrapped));
      // another layer of the same chain is another transport: it has a model of its own
      yield* Eth.blockNumber().pipe(over(wrapped));
      assert.deepStrictEqual(yield* counts, ["1 custom: 4", "1 custom: 2"]);
    }),
  );

  it.effect("is each chain's own: one wrap over a list makes one for each", () =>
    Effect.gen(function* () {
      const nodes = web((host) => (host === "one.example" ? "0x1" : "0x2"));
      const { counted, counts } = counting();
      // the second node says chain 1 too: a test node, checked against nothing here
      const list = [
        chain(1).pipe(Transport.http("https://one.example")),
        chain(1, { name: "Again" }).pipe(Transport.http("https://two.example")),
      ];
      const [one, two] = list.map(counted);
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 1n);
        yield* Eth.blockNumber();
      }).pipe(Effect.provide(Transport.layer(one!)), Effect.provide(nodes.layer));
      yield* Eth.blockNumber().pipe(
        Effect.provide(Transport.layer(two!)),
        Effect.provide(nodes.layer),
      );
      assert.deepStrictEqual(yield* counts, ["1 one.example: 3", "1 two.example: 2"]);
    }),
  );

  it.effect("is each chain's own under Transport.chains, made when the chain is first used", () =>
    Effect.gen(function* () {
      const nodes = web((host) => (host === "one.example" ? "0x1" : "0x2"));
      const { made, counted, counts } = counting();
      const answering = (id: number, height: number) =>
        Transport.fromLayer(
          Layer.succeed(Transport.Transport)({
            request: (method) => Effect.succeed(hex(method === "eth_chainId" ? id : height)),
          }),
        );
      const Chains = Transport.chains(
        [chain(1).pipe(answering(1, 10)), chain(2).pipe(answering(2, 20))].map(counted),
      );
      yield* Effect.gen(function* () {
        assert.strictEqual(made.length, 0);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(2)), 20n);
        assert.deepStrictEqual(yield* counts, ["2 custom: 2"]);
        assert.strictEqual(yield* Eth.blockNumber().pipe(Transport.on(1)), 10n);
        yield* Eth.blockNumber().pipe(Transport.on(2));
        // each kept: a chain used again has the model it had
        assert.deepStrictEqual(yield* counts, ["2 custom: 3", "1 custom: 2"]);
      }).pipe(Effect.provide(Chains), Effect.provide(nodes.layer));
    }),
  );

  it.effect("is each member's own in a fallback, and one more around it", () =>
    Effect.gen(function* () {
      let aFails = false;
      const nodes = web((host) =>
        host === "a.example" ? (aFails ? { status: 503 } : "0xa") : "0xb",
      );
      const { counted, counts } = counting();
      const Mainnet = Transport.layer(
        chain(1).pipe(
          Transport.fallback([
            flow(Transport.http("https://a.example/v1/key"), counted),
            flow(Transport.http(Redacted.make("https://b.example/v1/key")), counted),
          ]),
          counted,
        ),
      );
      yield* Effect.gen(function* () {
        // every member is built with the layer, in the order of the list, then what is around
        assert.deepStrictEqual(yield* counts, [
          "1 a.example: 0",
          "1 <redacted>: 0",
          "1 fallback(a.example, <redacted>): 0",
        ]);
        assert.strictEqual(yield* Eth.blockNumber(), 10n);
        assert.deepStrictEqual(yield* counts, [
          "1 a.example: 2",
          "1 <redacted>: 0",
          "1 fallback(a.example, <redacted>): 1",
        ]);
        aFails = true;
        assert.strictEqual(yield* Eth.blockNumber(), 11n);
        // the first member was asked and failed, the second was asked its chain and the request
        assert.deepStrictEqual(yield* counts, [
          "1 a.example: 3",
          "1 <redacted>: 2",
          "1 fallback(a.example, <redacted>): 2",
        ]);
      }).pipe(Effect.provide(Mainnet), Effect.provide(nodes.layer));
    }),
  );

  it.effect("limits each member by itself, with a model made for each", () =>
    Effect.gen(function* () {
      /** How many requests each node holds at a time, at most. */
      const most = { a: 0, b: 0 };
      const holding = { a: 0, b: 0 };
      const held = (name: "a" | "b") =>
        Transport.fromLayer(
          Layer.succeed(Transport.Transport)({
            request: (method) =>
              method === "eth_chainId"
                ? Effect.succeed("0x1")
                : Effect.gen(function* () {
                    most[name] = Math.max(most[name], ++holding[name]);
                    yield* Effect.yieldNow;
                    holding[name]--;
                    return name === "a" ? yield* Effect.fail(down) : "0x7";
                  }),
          }),
        );
      const limited = Transport.wrap({
        init: () => Semaphore.make(2),
        request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
      });
      yield* Effect.all(
        Array.from({ length: 8 }, () => Eth.blockNumber()),
        { concurrency: "unbounded" },
      ).pipe(
        over(
          chain(1).pipe(
            Transport.fallback([flow(held("a"), limited), flow(held("b"), limited)], {
              cooldown: 0,
            }),
          ),
        ),
      );
      // two at a time to the first, and two to the second: not two in all
      assert.deepStrictEqual(most, { a: 2, b: 2 });
    }),
  );

  it.effect("runs in the scope of the layer: what it forks ends when the layer is closed", () =>
    Effect.gen(function* () {
      const a = node(7);
      let fiber: Fiber.Fiber<never> | undefined;
      let ticks = 0;
      const ticking = Transport.wrap({
        init: () =>
          Effect.gen(function* () {
            fiber = yield* Effect.forkScoped(
              Effect.forever(
                Effect.andThen(
                  Effect.yieldNow,
                  Effect.sync(() => ticks++),
                ),
              ),
            );
            yield* Effect.addFinalizer(() => Effect.sync(() => (ticks = -1)));
          }),
        request: (request, next) => next(request),
      });
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Transport.layer(chain(1).pipe(a.connector, ticking)),
        scope,
      );
      yield* until(() => ticks > 3);
      // it runs for as long as the transport is there, whoever sends a request
      assert.strictEqual(yield* Effect.provide(Eth.blockNumber(), context), 7n);
      assert.isUndefined(fiber!.pollUnsafe());
      yield* Scope.close(scope, Exit.void);
      const exit = yield* Fiber.await(fiber!);
      assert.isTrue(Exit.hasInterrupts(exit));
      assert.strictEqual(ticks, -1);
    }),
  );

  it.effect("needs what it asks for, and so does `request`: the layer is given it", () =>
    Effect.gen(function* () {
      const a = node(7);
      const notes: Array<string> = [];
      const audited = Transport.wrap({
        init: () => Effect.map(Effect.service(Budget), ({ permits }) => permits),
        request: (request, next, { model: permits }) =>
          Audit.use((audit) => audit.note(`${request.method} of ${permits}`)).pipe(
            Effect.andThen(next(request)),
          ),
      });
      const Mainnet = Transport.layer(chain(1).pipe(a.connector, audited)).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Audit)({ note: (line) => Effect.sync(() => void notes.push(line)) }),
            Layer.succeed(Budget)({ permits: 8 }),
          ),
        ),
      );
      // whoever sends the request has neither service
      assert.strictEqual(yield* Eth.blockNumber().pipe(Effect.provide(Mainnet)), 7n);
      assert.deepStrictEqual(notes, ["eth_chainId of 8", "eth_blockNumber of 8"]);
    }),
  );

  it.effect("leaves a request what is its own: the span it was sent in", () =>
    Effect.gen(function* () {
      const a = node(7);
      const within: Array<ReadonlyArray<string>> = [];
      const names = (span: Option.Option<{ readonly _tag: string; readonly name?: string }>) => {
        const all: Array<string> = [];
        for (let at = span; Option.isSome(at);) {
          const { value } = at as Option.Some<{ name: string; parent?: typeof span }>;
          all.push(value.name);
          at = value.parent ?? Option.none();
        }
        return all;
      };
      const spied = Transport.wrap({
        request: (request, next) =>
          Effect.option(Effect.currentSpan).pipe(
            Effect.tap((span) => Effect.sync(() => within.push(names(span)))),
            Effect.andThen(next(request)),
          ),
      });
      // the layer is built inside a span of its own, which holds no request
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(
        Transport.layer(chain(1).pipe(a.connector, spied)),
        scope,
      ).pipe(Effect.withSpan("building"));
      yield* Eth.blockNumber().pipe(Effect.withSpan("mine"), Effect.provide(context));
      yield* Scope.close(scope, Exit.void);
      assert.deepStrictEqual(within, [
        ["eth_chainId", "eth_blockNumber", "mine"],
        ["eth_blockNumber", "mine"],
      ]);
    }),
  );
});

describe("the subscriptions of a wrapped transport", () => {
  it.effect("are those of the transport it wraps: there when it can push, and only then", () =>
    Effect.gen(function* () {
      const [a, plain] = [pusher("a"), node(7)];
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        assert.isTrue(yield* canPush);
        // what the node pushes comes as it is: a wrap of requests is not around it
        const { seen: heads } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => heads.length === 1);
        assert.deepStrictEqual(heads, [1n]);
      }).pipe(over(chain(1).pipe(a.connector, noting("wrap", seen))));
      yield* Effect.gen(function* () {
        assert.isFalse(yield* canPush);
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
      }).pipe(over(chain(1).pipe(plain.connector, noting("wrap", seen))));
    }),
  );

  it.effect("send eth_subscribe and eth_unsubscribe through `request`", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        const { seen: heads, fiber } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => heads.length === 1);
        yield* Fiber.interrupt(fiber);
        yield* until(() => a.sent("eth_unsubscribe").length === 1);
      }).pipe(over(chain(1).pipe(a.connector, noting("wrap", seen))));
      assert.deepStrictEqual(seen, [
        "wrap eth_chainId",
        "wrap eth_subscribe",
        "wrap eth_unsubscribe",
      ]);
    }),
  );

  it.effect("send them through every wrap, the last one first", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        const { seen: heads } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => heads.length === 1);
        assert.deepStrictEqual(heads, [1n]);
      }).pipe(over(chain(1).pipe(a.connector, noting("inner", seen), noting("outer", seen))));
      assert.deepStrictEqual(seen.slice(2), ["outer eth_subscribe", "inner eth_subscribe"]);
    }),
  );

  it.effect("send them with the params `request` sends on", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const pool = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
      // a subscription is a request too: one wrap of requests changes what is subscribed to
      const onlyPool = Transport.wrap({
        request: (request, next) =>
          request.method === "eth_subscribe" &&
          Array.isArray(request.params) &&
          request.params[0] === "logs"
            ? next({ ...request, params: ["logs", { ...request.params[1], address: pool }] })
            : next(request),
      });
      yield* Effect.gen(function* () {
        const { subscribe } = yield* Transport.Subscriptions;
        yield* Effect.forkChild(Stream.runDrain(subscribe(["logs", { topics: [] }])));
        yield* Effect.forkChild(Stream.runDrain(subscribe(["newHeads"])));
        yield* until(() => a.subscribed() === 2);
        assert.deepStrictEqual(
          a.sent("eth_subscribe").map((message) => message.params),
          [["logs", { topics: [], address: pool }], ["newHeads"]],
        );
      }).pipe(over(chain(1).pipe(a.connector, onlyPool)));
    }),
  );

  it.effect("send them through a wrap around a fallback, for the member that holds one", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        const { seen: heads } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => heads.length === 1);
        // the member that holds it goes away: the next one takes it, and the wrap is told
        a.lose();
        yield* until(() => b.subscribed() === 1);
        b.push(2);
        yield* until(() => heads.length === 2);
        assert.deepStrictEqual(heads, [1n, 2n]);
      }).pipe(
        over(
          chain(1).pipe(
            Transport.fallback([flow(a.connector, noting("a", seen)), b.connector]),
            noting("all", seen),
          ),
        ),
      );
      assert.deepStrictEqual(seen, [
        "all eth_chainId",
        "a eth_chainId",
        // of the first member: around all of them, then around it
        "all eth_subscribe",
        "a eth_subscribe",
        // of the second, which no wrap of its own is around
        "all eth_subscribe",
      ]);
    }),
  );

  it.effect("keep a secret URL out of what `request` is failed with", () =>
    Effect.gen(function* () {
      const url = `ws://${marker}.node.test/v2/${marker}`;
      const failures: Array<Transport.Error> = [];
      const spied = Transport.wrap({
        request: (request, next) =>
          Effect.tapError(next(request), (error) => Effect.sync(() => failures.push(error))),
      });
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(
          Stream.runDrain,
          Effect.flip,
          over(chain(1).pipe(Transport.webSocket(Redacted.make(url), { keepAlive: false }), spied)),
          Effect.provide(repeating),
        );
      // the wrap saw the failure of eth_subscribe, as its caller did: without the URL
      assert.strictEqual(failures.length, 1);
      assert.strictEqual(failures[0]!.message, "No eth_subscribe at <redacted>");
      assert.strictEqual(error.message, "No eth_subscribe at <redacted>");
      assert.notInclude(written(failures[0]) + written(error), marker);
    }),
  );

  it.effect(
    "are still handed over by a fallback when the connection of a wrapped member is lost",
    () =>
      Effect.gen(function* () {
        const [a, b] = [pusher("a"), pusher("b")];
        const seen: Array<string> = [];
        yield* Effect.gen(function* () {
          const { seen: heads } = yield* watching;
          yield* until(() => a.subscribed() === 1);
          a.push(1);
          yield* until(() => heads.length === 1);
          a.lose();
          yield* until(() => b.subscribed() === 1);
          b.push(7);
          yield* until(() => heads.length === 2);
          assert.deepStrictEqual(heads, [1n, 7n]);
        }).pipe(
          over(
            chain(1).pipe(Transport.fallback([flow(a.connector, noting("a", seen)), b.connector])),
          ),
        );
      }),
  );
});

describe("what the chain sets, through a wrap", () => {
  it.effect("is known of the wrapped transport: its id is not asked again", () =>
    Effect.gen(function* () {
      const a = node(7);
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Effect.all([Transport.chainId, Transport.chainId]), [1, 1]);
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
      }).pipe(over(chain(1).pipe(a.connector, noting("wrap", seen))));
      // the one question is the check of the layer
      assert.deepStrictEqual(seen, ["wrap eth_chainId", "wrap eth_blockNumber"]);
    }),
  );

  it.effect("places Multicall3 from the first group: nothing is spent to find out", () =>
    Effect.gen(function* () {
      // deployed in block 6: at an earlier block there is no code at its address
      const fake = FakeNode.make();
      const seen: Array<string> = [];
      const at = (block: bigint) => Call.all(reads(2)).pipe(Call.block(block));
      yield* Effect.all([at(5n), at(6n), Call.all(reads(2))], { concurrency: 1 }).pipe(
        over(
          chain(10, { contracts: multicall3(6n) }).pipe(
            Transport.fromLayer(Layer.succeed(Transport.Transport)(fake.transport)),
            noting("wrap", seen),
          ),
        ),
      );
      assert.deepStrictEqual(
        callsOf(fake).map(({ block, placed }) => [block, placed]),
        [
          // before the block it was deployed in: placed at once, where a node would answer 0x
          ["0x5", true],
          ["0x6", false],
          ["latest", false],
        ],
      );
      // one request for each group, and none to probe
      assert.deepStrictEqual(seen, [
        "wrap eth_chainId",
        "wrap eth_call",
        "wrap eth_call",
        "wrap eth_call",
      ]);
    }),
  );
});
