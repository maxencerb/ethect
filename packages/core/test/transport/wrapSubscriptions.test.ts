import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Exit, Fiber, Layer, Redacted, Ref, Scope, Stream } from "effect";
import { flow } from "effect/Function";
import { Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { chain } from "../harness/chains.ts";
import { marker, written } from "../harness/leaks.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { canPush, header, pusher, repeating, until, watching } from "../harness/pushers.ts";

const hex = (value: number) => `0x${value.toString(16)}`;

/** A node on chain 1 that does not push: it answers every call but `eth_chainId` with 7. */
const plain = () => {
  const calls: Array<string> = [];
  return {
    calls,
    connector: Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) =>
          Effect.sync(() => {
            calls.push(method);
            return method === "eth_chainId" ? "0x1" : "0x7";
          }),
      }),
    ),
  };
};

/** Runs a program over chain 1, as `wrapped` gives it. */
const over = <R, Provided>(wrapped: Transport.Connected<R, Provided>) =>
  Effect.provide(Transport.layer(wrapped));

/** A wrap of requests that writes down what it is asked, under a name. */
const noting = (name: string, seen: Array<string>) =>
  Transport.wrap({
    request: (request, next) =>
      Effect.suspend(() => {
        seen.push(`${name} ${request.method}`);
        return next(request);
      }),
  });

/** A wrap of subscriptions that writes down each one it is asked for, under a name. */
const subscribing = (name: string, seen: Array<string>) =>
  Transport.wrapSubscriptions({
    subscribe: (params, next) =>
      Stream.suspend(() => {
        seen.push(`${name} subscribes ${String(params[0])}`);
        return next(params);
      }),
  });

describe("Transport.wrapSubscriptions", () => {
  it.effect("is told each subscription: each time the node takes one, and what it pushes", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const taken: Array<string> = [];
      const doubled = Transport.wrapSubscriptions({
        subscribe: (params, next, { chain, transport, model }) =>
          next(params).pipe(
            Stream.tap((opened) =>
              Effect.sync(() =>
                taken.push(
                  `${chain.id} ${transport} ${String(model)} ${String(params[0])} ${opened.id}`,
                ),
              ),
            ),
            // every head, as one ten blocks later
            Stream.map((opened) => ({
              ...opened,
              items: Stream.map(opened.items, (head) => {
                const pushed = head as ReturnType<typeof header>;
                return { ...pushed, number: hex(Number(pushed.number) + 10) };
              }),
            })),
          ),
      });
      yield* Effect.gen(function* () {
        // the items alone, as `Eth.subscribe` reads them
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => seen.length === 1);
        assert.deepStrictEqual(seen, [11n]);
        // without `init`, the model is `undefined`
        assert.deepStrictEqual(taken, ["1 custom undefined newHeads 0xa1"]);
        // and each time it is taken, as `Block.watch` and `Ev.watch` read them
        const { opened } = yield* Transport.Subscriptions;
        const items: Array<unknown> = [];
        yield* opened(["newHeads"]).pipe(
          Stream.switchMap(({ items }) => items),
          Stream.runForEach((item) => Effect.sync(() => items.push(item))),
          Effect.forkChild,
        );
        yield* until(() => a.subscribed() === 2);
        a.push(2);
        yield* until(() => items.length === 1);
        assert.deepStrictEqual(items, [{ ...header(2), number: "0xc" }]);
        assert.deepStrictEqual(taken, [
          "1 custom undefined newHeads 0xa1",
          "1 custom undefined newHeads 0xa2",
        ]);
        // the first subscription is another one: it was pushed nothing under the second id
        assert.deepStrictEqual(seen, [11n]);
      }).pipe(over(chain(1).pipe(a.connector, doubled)));
    }),
  );

  it.effect("opens a subscription with the params `subscribe` sends on", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const pool = "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640";
      const onlyPool = Transport.wrapSubscriptions({
        subscribe: (params, next) =>
          params[0] === "logs"
            ? next(["logs", { ...(params[1] as object), address: pool }])
            : next(params),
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

  it.effect("leaves the requests of its transport as they are", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const seen: Array<string> = [];
      yield* Effect.gen(function* () {
        assert.strictEqual(yield* Eth.blockNumber(), 10n);
        assert.strictEqual(yield* Transport.chainId, 1);
      }).pipe(over(chain(1).pipe(a.connector, subscribing("wrap", seen))));
      assert.deepStrictEqual(
        a.socket.sent.map((message) => message.method),
        ["eth_chainId", "eth_blockNumber"],
      );
      assert.deepStrictEqual(seen, []);
    }),
  );

  it.effect("does nothing on a transport that does not push: neither `init` nor `subscribe`", () =>
    Effect.gen(function* () {
      let made = 0;
      let called = 0;
      const watched = Transport.wrapSubscriptions({
        init: () => Effect.sync(() => ++made),
        subscribe: (params, next) => {
          called++;
          return next(params);
        },
      });
      // a layer of one's own that provides `Transport` alone
      const node = plain();
      yield* Effect.gen(function* () {
        assert.isFalse(yield* canPush);
        assert.strictEqual(yield* Eth.blockNumber(), 7n);
      }).pipe(over(chain(1).pipe(node.connector, watched)));
      assert.deepStrictEqual(node.calls, ["eth_chainId", "eth_blockNumber"]);
      // HTTP, said or as the public URL of a chain that was given no transport
      const web = MockHttp.make((body) =>
        Effect.succeed(
          MockHttp.json(MockHttp.result(body, body.method === "eth_chainId" ? "0x1" : "0x9")),
        ),
      );
      const open = chain(1, { rpc: { http: ["https://public.example"] } });
      for (const wrapped of [
        chain(1).pipe(Transport.http("https://a.example"), watched),
        open.pipe(Transport.publicNode, watched),
      ]) {
        yield* Effect.gen(function* () {
          assert.isFalse(yield* canPush);
          assert.strictEqual(yield* Eth.blockNumber(), 9n);
        }).pipe(over(wrapped), Effect.provide(web.layer));
      }
      assert.deepStrictEqual([made, called], [0, 0]);
      // and on one that pushes, both run
      const a = pusher("a");
      yield* Effect.gen(function* () {
        assert.isTrue(yield* canPush);
        yield* watching;
        yield* until(() => a.subscribed() === 1);
      }).pipe(over(chain(1).pipe(a.connector, watched)));
      assert.deepStrictEqual([made, called], [1, 1]);
    }),
  );

  it.effect(
    "goes with a wrap of requests: each sees the subscription, the last written first",
    () =>
      Effect.gen(function* () {
        const a = pusher("a");
        const seen: Array<string> = [];
        yield* Effect.gen(function* () {
          const { seen: heads } = yield* watching;
          yield* until(() => a.subscribed() === 1);
          a.push(1);
          yield* until(() => heads.length === 1);
          assert.deepStrictEqual(heads, [1n]);
        }).pipe(
          over(
            chain(1).pipe(
              a.connector,
              noting("inner", seen),
              subscribing("inner", seen),
              noting("outer", seen),
              subscribing("outer", seen),
            ),
          ),
        );
        assert.deepStrictEqual(seen, [
          "outer subscribes newHeads",
          "inner subscribes newHeads",
          // the chain is asked once there is a connection, and the node takes nothing before
          "outer eth_chainId",
          "inner eth_chainId",
          // the call of the subscription is a request: through the wraps of requests, under both
          "outer eth_subscribe",
          "inner eth_subscribe",
        ]);
      }),
  );

  it.effect("around a fallback, is told each time a member takes the subscription", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      const taken: Array<string> = [];
      const told = Transport.wrapSubscriptions({
        subscribe: (params, next, { transport }) =>
          next(params).pipe(
            Stream.tap((opened) => Effect.sync(() => taken.push(`${transport} ${opened.id}`))),
          ),
      });
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => seen.length === 1);
        // the member that holds it goes away: the next one takes it
        a.lose();
        yield* until(() => b.subscribed() === 1);
        b.push(2);
        yield* until(() => seen.length === 2);
        assert.deepStrictEqual(seen, [1n, 2n]);
      }).pipe(over(chain(1).pipe(Transport.fallback([a.connector, b.connector]), told)));
      assert.deepStrictEqual(taken, [
        "fallback(custom, custom) 0xa1",
        "fallback(custom, custom) 0xb1",
      ]);
    }),
  );

  it.effect("as a member, comes with its transport, and a fallback still hands over", () =>
    Effect.gen(function* () {
      const [a, b] = [pusher("a"), pusher("b")];
      const seen: Array<string> = [];
      const member = flow(a.connector, noting("a", seen), subscribing("a", seen));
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
      }).pipe(over(chain(1).pipe(Transport.fallback([member, b.connector]))));
      // the second member has no wrap of its own
      assert.deepStrictEqual(seen, ["a subscribes newHeads", "a eth_chainId", "a eth_subscribe"]);
    }),
  );

  it.effect("keeps a secret URL out of what `subscribe` is failed with", () =>
    Effect.gen(function* () {
      const url = `ws://${marker}.node.test/v2/${marker}`;
      const failures: Array<Transport.Error> = [];
      const wheres: Array<string> = [];
      const spied = Transport.wrapSubscriptions({
        subscribe: (params, next, { transport }) => {
          wheres.push(transport);
          return next(params).pipe(
            Stream.tapError((error) => Effect.sync(() => failures.push(error))),
          );
        },
      });
      const error = yield* Eth.subscribe
        .newHeads()
        .pipe(
          Stream.runDrain,
          Effect.flip,
          over(chain(1).pipe(Transport.webSocket(Redacted.make(url), { keepAlive: false }), spied)),
          Effect.provide(repeating),
        );
      assert.deepStrictEqual(wheres, ["<redacted>"]);
      assert.strictEqual(failures.length, 1);
      assert.strictEqual(failures[0]!.message, "No eth_subscribe at <redacted>");
      assert.notInclude(written(failures[0]) + written(error), marker);
    }),
  );
});

class Audit extends Context.Service<
  Audit,
  { readonly note: (line: string) => Effect.Effect<void> }
>()("test/wrapSubscriptions/Audit") {}

class Budget extends Context.Service<Budget, { readonly label: string }>()(
  "test/wrapSubscriptions/Budget",
) {}

describe("the model of a wrap of subscriptions", () => {
  /** A wrap that counts what each transport it is on is pushed, and says where each is. */
  const counting = () => {
    const made: Array<{ readonly where: string; readonly count: Ref.Ref<number> }> = [];
    const counted = Transport.wrapSubscriptions({
      init: ({ chain, transport }) =>
        Effect.map(Ref.make(0), (count) => {
          made.push({ where: `${chain.id} ${transport}`, count });
          return count;
        }),
      subscribe: (params, next, { model: count }) =>
        next(params).pipe(
          Stream.map((opened) => ({
            ...opened,
            items: Stream.tap(opened.items, () => Ref.update(count, (n) => n + 1)),
          })),
        ),
    });
    const counts = Effect.forEach(made, ({ where, count }) =>
      Effect.map(Ref.get(count), (n) => `${where}: ${n}`),
    );
    return { made, counted, counts: Effect.suspend(() => counts) };
  };

  it.effect("is made by `init` once, when the layer is built, and told to every subscription", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const { made, counted, counts } = counting();
      const wrapped = chain(1).pipe(a.connector, counted);
      // a wrap is a description: nothing is made until a layer is built
      assert.strictEqual(made.length, 0);
      yield* Effect.gen(function* () {
        assert.strictEqual(made.length, 1);
        // two subscriptions of one transport share its model
        const first = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => first.seen.length === 1);
        const second = yield* watching;
        yield* until(() => a.subscribed() === 2);
        a.push(2);
        yield* until(() => second.seen.length === 1);
        assert.deepStrictEqual(yield* counts, ["1 custom: 2"]);
      }).pipe(over(wrapped));
      // another layer of the same chain is another transport: it has a model of its own
      yield* Effect.void.pipe(over(wrapped));
      assert.deepStrictEqual(yield* counts, ["1 custom: 2", "1 custom: 0"]);
    }),
  );

  it.effect("is each member's own in a fallback that pushes, and one more around it", () =>
    Effect.gen(function* () {
      const [a, b, c] = [pusher("a"), pusher("b"), plain()];
      const { counted, counts } = counting();
      yield* Effect.gen(function* () {
        // the member that does not push has none: nothing ran for it
        assert.deepStrictEqual(yield* counts, [
          "1 custom: 0",
          "1 custom: 0",
          "1 fallback(custom, custom, custom): 0",
        ]);
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => seen.length === 1);
        a.lose();
        yield* until(() => b.subscribed() === 1);
        b.push(2);
        b.push(3);
        yield* until(() => seen.length === 3);
        assert.deepStrictEqual(yield* counts, [
          "1 custom: 1",
          "1 custom: 2",
          "1 fallback(custom, custom, custom): 3",
        ]);
      }).pipe(
        over(
          chain(1).pipe(
            Transport.fallback([
              flow(a.connector, counted),
              flow(c.connector, counted),
              flow(b.connector, counted),
            ]),
            counted,
          ),
        ),
      );
    }),
  );

  it.effect("runs in the scope of the layer: what it forks ends when the layer is closed", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      let fiber: Fiber.Fiber<never> | undefined;
      let ticks = 0;
      const ticking = Transport.wrapSubscriptions({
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
        subscribe: (params, next) => next(params),
      });
      const scope = yield* Scope.make();
      yield* Layer.buildWithScope(Transport.layer(chain(1).pipe(a.connector, ticking)), scope);
      yield* until(() => ticks > 3);
      assert.isUndefined(fiber!.pollUnsafe());
      yield* Scope.close(scope, Exit.void);
      const exit = yield* Fiber.await(fiber!);
      assert.isTrue(Exit.hasInterrupts(exit));
      assert.strictEqual(ticks, -1);
    }),
  );

  it.effect("needs what it asks for, and so does `subscribe`: the layer is given it", () =>
    Effect.gen(function* () {
      const a = pusher("a");
      const notes: Array<string> = [];
      const audited = Transport.wrapSubscriptions({
        init: () => Effect.map(Effect.service(Budget), ({ label }) => label),
        subscribe: (params, next, { model: label }) =>
          next(params).pipe(
            Stream.tap((opened) =>
              Audit.use((audit) => audit.note(`${label} ${String(params[0])} ${opened.id}`)),
            ),
          ),
      });
      const Mainnet = Transport.layer(chain(1).pipe(a.connector, audited)).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Audit)({ note: (line) => Effect.sync(() => void notes.push(line)) }),
            Layer.succeed(Budget)({ label: "mine" }),
          ),
        ),
      );
      // whoever subscribes has neither service
      yield* Effect.gen(function* () {
        const { seen } = yield* watching;
        yield* until(() => a.subscribed() === 1);
        a.push(1);
        yield* until(() => seen.length === 1);
      }).pipe(Effect.provide(Mainnet));
      assert.deepStrictEqual(notes, ["mine newHeads 0xa1"]);
    }),
  );
});
