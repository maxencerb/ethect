/**
 * One payment is made once, and nobody is told it was not made while it may be: with bundlers and
 * nodes that lose their answers, that are behind, and that say what is wrong.
 */
import { assert } from "@effect/vitest";
import { Clock, Context, Deferred, Effect, Fiber, Layer, Logger, Result } from "effect";
import { anvil as anvilChain } from "../../src/chains.ts";
import { uint192 } from "../../src/abi/types/integers.ts";
import * as Fn from "../../src/contract/Fn.ts";
import { Bundler, EntryPoint, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import {
  type Address,
  Delegation,
  Hash,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import type { _ } from "../../src/internal/names.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { fromLayer } from "../../src/transport/connector.ts";
import { Token } from "../contract/definitions.ts";
import { hurriedAnvil as anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { jump } from "../harness/hurry.ts";
import {
  aheadOfTime,
  aLook,
  eventually,
  FIFTEEN_SECONDS,
  onceReplaced,
  quickly,
  TWO_MINUTES,
} from "../tx/kit.ts";
import { chain as delegatedChain, newcomers, OfKey } from "./delegated.ts";
import {
  arrived,
  between,
  betweenNode,
  bob,
  bundled,
  dated,
  deployed,
  funded,
  giving,
  key,
  Mine,
  overOnce,
  Owned,
  recorded,
  sentTo,
  setup,
  silence,
} from "./kit.ts";

/** A bundler that keeps the operations until a test has it send them. */
const Manual = TestBundler.layer({ manual: true });

const answered = (code: number, message: string): Effect.Effect<never, Transport.Error> =>
  Effect.fail(RpcError.fromWire({ code, message }));

/** A server that refuses a request before anybody reads it, or fails at it. */
const httpStatus = (status: number): Effect.Effect<never, Transport.Error> =>
  Effect.fail(
    new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status, body: "" },
      message: `The bundler answered with HTTP status ${status}`,
    }),
  );

/** An account that is there, with ten tokens of which it pays four: once. */
const ready = (token: Address.Address) =>
  Effect.gen(function* () {
    const me = yield* funded;
    yield* Tx.send(giving(token, me, 0n));
    return { me, pay: Token(token).transfer(bob, 4n) };
  });

/** What a signer says of what it gave. */
const lookAt = Effect.fnUntraced(function* (pending: Tx.Pending) {
  assert(pending._tag === "Handle");
  const { status } = yield* Signer.Sender;
  return yield* status(pending);
});
const statusOf = (pending: Tx.Pending) => Effect.map(lookAt(pending), ({ _tag }) => _tag);

const increment = Fn.nonpayable<[key: _]>()("incrementNonce", { inputs: [uint192] });

/** Has an account use its nonce with no operation: the entry point logs nothing of it. */
const incrementNonce = Effect.fnUntraced(function* (me: Address.Address) {
  yield* Anvil.impersonateAccount(me);
  yield* Eth.sendTransactionSync({
    from: me,
    to: EntryPoint.v06.address,
    data: yield* Fn.encodeCall(increment(0n)),
  });
});

/** What the program logs as a warning. */
const warnings = () => {
  const said: Array<string> = [];
  const logger = Logger.make(({ logLevel, message }) => {
    if (logLevel === "Warn") said.push(String(message));
  });
  return { said, layer: Logger.layer([logger]) };
};

anvil("A payment is made once", (it) => {
  it.effect("when the bundler that took it is lost, and the next one was not given it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const bundler = Effect.map(Layer.build(TestBundler.layer()), (context) =>
        Context.get(context, Bundler.Bundler),
      );
      const [one, two] = [yield* bundler, yield* bundler];
      let sent = 0;
      const losing = Transport.Transport.of({
        request: (method, params) =>
          method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.andThen(one.transport.request(method, params), silence)
            : one.transport.request(method, params),
      });
      const through = (transport: Transport.Transport["Service"]) =>
        fromLayer(Layer.succeed(Transport.Transport)(transport));
      const Both = Bundler.layer(
        anvilChain.pipe(Transport.fallback([through(losing), through(two.transport)])),
        { fees: one.fees },
      );
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        yield* Tx.send(pay);
      }).pipe(Effect.provide(Mine()), provide, Effect.provide(Both));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      // the same bytes went out again, until the first one said that it has them
      assert.strictEqual(new Set(operations.map(({ signature }) => signature)).size, 2);
    }),
  );

  for (const [name, byHash] of [
    ["does not know the operation", Effect.succeed(null)],
    ["has too many requests to say", answered(-32005, "Too many requests")],
  ] as const) {
    it.effect(`when a client sends it twice, and the bundler ${name}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const twice = between((request) => (method, params) => {
          if (method === "eth_getUserOperationByHash") return byHash;
          // the first answer is lost inside the client: the program sees the second one
          return method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.andThen(request(method, params), request(method, params))
            : request(method, params);
        });
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          yield* Tx.send(pay);
        }).pipe(Effect.provide(Mine()), twice, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
        assert.strictEqual(sent, 2);
      }),
    );
  }

  it.effect("when its answer was lost, and the bundler knows the same bytes", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { said, layer } = warnings();
      const answers: Array<string> = [];
      const losing = between(
        (request) => (method, params) =>
          method !== "eth_sendUserOperation"
            ? request(method, params)
            : Effect.tapError(request(method, params), (error) =>
                Effect.sync(() => answers.push(error.message)),
              ).pipe(
                Effect.tap(() => Effect.sync(() => answers.push("taken"))),
                Effect.andThen(silence),
              ),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const handle = yield* jump(Tx.submit(giving(token, me)));
        yield* TestBundler.bundle;
        yield* Tx.wait(handle);
      }).pipe(Effect.provide([Mine(), layer]), losing);
      assert.deepStrictEqual([answers, said], [["taken", "Already known"], []]);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("when it left the account with too little to be sent again", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let sent = 0;
      const node = yield* Transport.Transport;
      const emptied = between(
        (request) => (method, params) =>
          method === "eth_sendUserOperation" && ++sent === 2
            ? Effect.gen(function* () {
                yield* request(method, params);
                const [{ sender }] = params as unknown as [{ sender: string }];
                yield* node.request("anvil_setBalance", [sender, "0x0"]);
                // AA21: the entry point looks at the balance before the nonce
                return yield* request(method, params);
              })
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        yield* Tx.send(pay);
      }).pipe(Effect.provide(Mine()), emptied, Effect.provide(TestBundler.layer()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  it.effect(
    "when its answer was lost, and another program used its nonce: a reorg may undo it",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const node = yield* Transport.Transport;
        const { operations, provide } = recorded();
        const { said, layer } = warnings();
        yield* Effect.gen(function* () {
          const me = yield* funded;
          yield* Tx.send(giving(token, me, 0n)).pipe(Effect.provide(Owned()));
          const other = Tx.send(Token(token).transfer(bob, 1n)).pipe(
            Effect.provide(Owned()),
            Effect.provideService(Transport.Transport, node),
            Effect.orDie,
          );
          let sent = 0;
          const overtaken = between((request) => (method, params) => {
            if (method !== "eth_sendUserOperation") return request(method, params);
            sent += 1;
            // this bundler looks at the nonce before it looks at what it has
            if (sent > 1) return answered(-32500, "AA25 invalid account nonce");
            return request(method, params).pipe(Effect.andThen(other), Effect.andThen(silence));
          });
          const pending = yield* jump(Tx.submit(Token(token).transfer(bob, 4n))).pipe(
            Effect.provide(Mine()),
            provide,
            overtaken,
          );
          // the same bytes twice, and nothing on another nonce
          assert.lengthOf(operations, 2);
          assert.deepStrictEqual(operations[1], operations[0]);
          assert(pending._tag === "Handle");
          assert.lengthOf(said, 1);
          assert.include(said[0]!, pending.id);
          assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
          yield* node.request("anvil_rollback", [1]);
          yield* bundled;
          assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
        }).pipe(Effect.provide([Mine(), layer]));
      }).pipe(Effect.provide(Manual)),
  );

  // The bundler has the operation in each, and does not say so.
  for (const [name, answer] of [
    ["no answer, for two minutes", silence as Effect.Effect<unknown, Transport.Error>],
    ["an answer that is no hash", Effect.succeed({ hash: "0x" })],
    ["an error of its own", answered(-32603, "Internal error")],
    ["an error nobody knows", answered(-32000, "upstream says no")],
    ["too many requests, for two minutes", answered(-32005, "Too many requests")],
    ["HTTP 502, for two minutes", httpStatus(502)],
    // the words of a gateway, with a code it has for everything: they only sound like a refusal
    [
      "a request that expired",
      answered(-32000, "The request expired before the upstream answered"),
    ],
    ["a timeout on the way", answered(-32000, "timeout while saving the paymaster balance")],
    ["a signature that is not its own", answered(-32011, "cannot check the request signature")],
  ] as const) {
    it.effect(`when the bundler takes it and gives ${name}: a handle, and a warning`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const mute = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation" || ++sent === 1) return request(method, params);
          return sent === 2 ? Effect.andThen(request(method, params), answer) : answer;
        });
        const { said, layer } = warnings();
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const pending = yield* jump(Tx.submit(pay));
          assert.strictEqual((yield* Tx.wait(pending)).length, 1);
          assert(pending._tag === "Handle");
          assert.strictEqual(said.length, 1);
          assert.include(said[0]!, pending.id);
        }).pipe(
          Effect.provide(Mine()),
          mute,
          Effect.provide(TestBundler.layer()),
          Effect.provide(layer),
        );
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }),
    );
  }

  it.effect("when the bundler takes it and hangs: two minutes later there is a handle", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let sent = 0;
      const hanging = between((request) => (method, params) => {
        if (method !== "eth_sendUserOperation" || ++sent === 1) return request(method, params);
        return Effect.andThen(Effect.ignore(request(method, params)), Effect.never);
      });
      const { said, layer } = warnings();
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const [pending, took] = yield* jump(
          Effect.gen(function* () {
            const start = yield* Clock.currentTimeMillis;
            const pending = yield* Tx.submit(pay);
            return [pending, (yield* Clock.currentTimeMillis) - start] as const;
          }),
        );
        // four times 30 seconds, and the pauses: the last one had what was left
        assert.isAbove(took, 110_000);
        assert.isAtMost(took, 120_000);
        assert.strictEqual(sent, 5);
        assert.strictEqual(said.length, 1);
        yield* Tx.wait(pending);
      }).pipe(
        Effect.provide(Mine()),
        hanging,
        Effect.provide(TestBundler.layer()),
        Effect.provide(layer),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );

  for (const [name, first, then] of [
    ["it said too many requests", answered(-32005, "Too many requests"), "AA21"],
    ["its answer was lost", silence, "HTTP status 401"],
  ] as const) {
    it.effect(`when the bundler took it, ${name}, and refuses the same bytes: ${then}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const refusing = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation") return request(method, params);
          sent += 1;
          if (sent === 2) return Effect.andThen(request(method, params), first);
          if (sent !== 3) return request(method, params);
          return then === "AA21" ? answered(-32500, "AA21 didn't pay prefund") : httpStatus(401);
        });
        yield* Effect.gen(function* () {
          const me = yield* funded;
          const deployed = yield* Tx.submit(giving(token, me, 0n));
          yield* TestBundler.bundle;
          yield* Tx.wait(deployed);
          const pending = yield* jump(Tx.submit(Token(token).transfer(bob, 4n)));
          assert.strictEqual(sent, 3);
          assert.strictEqual(yield* statusOf(pending), "Pending");
          yield* TestBundler.bundle;
          yield* Tx.wait(pending);
        }).pipe(Effect.provide(Mine()), refusing);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  for (const status of [401, 403]) {
    it.effect(`and never, when the server lets nobody in: HTTP ${status}, asked once`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        let shut = false;
        const door = between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation") return request(method, params);
          sent += 1;
          return shut ? httpStatus(status) : request(method, params);
        });
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          shut = true;
          const error = yield* Effect.flip(Tx.submit(pay));
          assert(error._tag === "TransportError");
          assert.strictEqual(sent, 2);
          // signed in again: nothing was sent, so the same payment is made
          shut = false;
          yield* Tx.send(pay);
        }).pipe(Effect.provide(Mine()), door, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }),
    );
  }

  it.effect("when a refusal comes after an answer that was lost, whatever it says", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let sent = 0;
      const confused = between((request) => (method, params) => {
        if (method !== "eth_sendUserOperation") return request(method, params);
        sent += 1;
        if (sent === 1) return request(method, params);
        return sent === 2 ? silence : answered(-32500, "AA23 reverted");
      });
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* jump(Tx.submit(pay));
        // nobody has it, and nobody can say so: it stays pending, and is not signed again
        assert.strictEqual(yield* statusOf(pending), "Pending");
        assert.strictEqual(sent, 3);
      }).pipe(Effect.provide(Mine()), confused, Effect.provide(TestBundler.layer()));
    }),
  );

  it.effect(
    "and when nobody has it, its wait says so after two minutes: it is lost, not dropped",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        let looks = 0;
        const losing = between((request) => (method, params) => {
          if (method === "eth_getUserOperationByHash") looks += 1;
          return method === "eth_sendUserOperation" && ++sent > 1
            ? answered(-32603, "Internal error")
            : request(method, params);
        });
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const pending = yield* jump(Tx.submit(pay));
          const clock = aheadOfTime();
          const waiting = yield* Effect.forkChild(clock.provide(Effect.flip(Tx.wait(pending))));
          // its two minutes begin when the first answer is read: the second look comes after that
          yield* eventually(() => looks >= 2);
          assert.isUndefined(waiting.pollUnsafe());
          yield* clock.skip(TWO_MINUTES);
          // it looks again at each block, and how many it takes is its own to say
          while (waiting.pollUnsafe() === undefined) {
            const before = looks;
            yield* Chain.mine();
            yield* eventually(() => looks > before || waiting.pollUnsafe() !== undefined);
          }
          assert.isAtLeast(looks, 3);
          const error = yield* Fiber.join(waiting);
          assert.instanceOf(error, Tx.Lost);
          assert.deepStrictEqual([error.reason._tag, error.pending], ["UnknownBatch", pending]);
          assert.isFalse(Tx.isOutcome(error));
        }).pipe(Effect.provide(Mine()), losing, Effect.provide(TestBundler.layer()));
      }),
  );

  /** What a look at a payment says, or fails with. */
  const whatIsSaid = (clock: ReturnType<typeof aheadOfTime>, pending: Tx.Pending) =>
    Effect.match(clock.provide(lookAt(pending)), {
      onSuccess: ({ _tag }) => _tag as string,
      onFailure: (error) => (error._tag === "SignerError" ? error.reason._tag : error._tag),
    });

  /** A payment of four that waits in a bundler, and a look at it. */
  const waiting = Effect.fnUntraced(function* (token: Address.Address) {
    const clock = aheadOfTime();
    const first = yield* Tx.submit(giving(token, yield* funded, 0n));
    yield* bundled;
    yield* Tx.wait(first);
    const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
    const look = whatIsSaid(clock, pending);
    /** Two looks, and two minutes with none. */
    const twice = Effect.tap(Effect.all([look, look]), () => clock.skip(TWO_MINUTES));
    return { clock, pending, look, twice };
  });

  it.effect(
    "and not before its bundler said for two minutes, look after look, that it is not there",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let isThere = false;
        let isBusy = false;
        const forgetting = between((request) => (method, params) => {
          if (method !== "eth_getUserOperationByHash" || isThere) return request(method, params);
          return isBusy ? answered(-32005, "Too many requests") : Effect.succeed(null);
        });
        yield* Effect.gen(function* () {
          const { look, twice } = yield* waiting(token);
          const looks = [...(yield* twice)];
          // no answer proves nothing, however often there is none: the look fails with it
          isBusy = true;
          looks.push(yield* look, yield* look, yield* look);
          // it is there: the two minutes start again
          isThere = true;
          looks.push(yield* look);
          [isThere, isBusy] = [false, false];
          looks.push(...(yield* twice), yield* look, yield* look, yield* look);
          assert.deepStrictEqual(looks, [
            "Pending",
            "Pending",
            "Unknown",
            "Unknown",
            "Unknown",
            "Pending",
            "Pending",
            "Pending",
            "Pending",
            "Pending",
            "UnknownBatch",
          ]);
        }).pipe(Effect.provide(Mine()), forgetting);
      }).pipe(Effect.provide(Manual)),
  );

  it.effect("and not because the date of the machine is set two minutes later", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationByHash" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pending } = yield* waiting(token);
        const looks: Array<string> = [];
        for (const minutes of [0, 2, 4, 6, 8]) {
          looks.push(yield* dated(minutes * 60_000)(statusOf(pending)));
        }
        assert.deepStrictEqual(new Set(looks), new Set(["Pending"]));
      }).pipe(Effect.provide(Mine()), forgetting);
    }).pipe(Effect.provide(Manual)),
  );

  /**
   * Alto: it gives nothing by the hash of an operation, as until a block has it, and says where one
   * is in its own way.
   */
  const inAlto = (says: () => Effect.Effect<unknown, Transport.Error>) =>
    between((request) => (method, params) => {
      if (method === "eth_getUserOperationByHash") return Effect.succeed(null);
      return method === "pimlico_getUserOperationStatus"
        ? Effect.suspend(says)
        : request(method, params);
    });
  const standing = (status: string) => Effect.succeed({ status, transactionHash: null });

  it.effect("and not while Alto has it, which says so in its own way", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let said = "";
      let asked = 0;
      const alto = inAlto(() => {
        asked += 1;
        return standing(said);
      });
      yield* Effect.gen(function* () {
        const { clock, look, twice } = yield* waiting(token);
        for (said of ["queued", "not_submitted", "submitted", "included"]) {
          assert.deepStrictEqual([...(yield* twice), yield* look], Array(3).fill("Pending"));
        }
        // each time the two minutes start again, and in the first of them it is not asked
        assert.strictEqual(asked, 4);
        const looks = [yield* look];
        for (said of ["not_found", "not_found", "rejected", "failed", "reverted"]) {
          yield* clock.skip(TWO_MINUTES / 4);
          looks.push(yield* look);
        }
        const isLost = Array(2).fill("UnknownBatch");
        assert.deepStrictEqual(looks, [...Array(4).fill("Pending"), ...isLost]);
        assert.strictEqual(asked, 8);
        yield* bundled;
        assert.strictEqual(yield* look, "Included");
      }).pipe(Effect.provide(Mine()), alto);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [what, says] of [
    ["has too many requests", answered(-32005, "Too many requests")],
    ["has too many requests: HTTP 429", httpStatus(429)],
    ["is restarted: HTTP 503", httpStatus(503)],
    ["does not answer", silence],
    ["is slow: HTTP 408", httpStatus(408)],
    ["lets nobody ask: HTTP 401", httpStatus(401)],
    ["is no longer paid for: HTTP 402", httpStatus(402)],
    ["is behind a server that refuses that: HTTP 403", httpStatus(403)],
    ["fails at it", answered(-32603, "Internal error")],
    [
      "fails at it, in many words",
      answered(-32603, "The method failed: its store is not available"),
    ],
    ["passes on what its database said", answered(-32000, "request timed out")],
    ["says what nobody can read", Effect.succeed(null)],
    ["has a word for it that nobody knows", standing("resting")],
  ] as const) {
    it.effect(`and not because Alto ${what}: that look fails, and the next one asks again`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let isAway = true;
        const alto = inAlto(() => (isAway ? says : standing("not_submitted")));
        yield* Effect.gen(function* () {
          const { look, twice } = yield* waiting(token);
          yield* twice;
          assert.deepStrictEqual([yield* look, yield* look], ["Unknown", "Unknown"]);
          isAway = false;
          assert.strictEqual(yield* look, "Pending");
        }).pipe(Effect.provide(Mine()), alto);
      }).pipe(Effect.provide(Manual)),
    );
  }

  for (const [what, refusal] of [
    ["is another one", answered(-32601, "Method not found")],
    ["is that of Candide", answered(-32600, "Unsupported method")],
    ["is behind one that has nothing there: HTTP 404", httpStatus(404)],
    ["is behind one that never will: HTTP 501", httpStatus(501)],
    ["is behind one that says so as a wallet does", answered(4200, "Not by me")],
    ["says so in words", answered(-32603, "Method not found")],
    [
      "says so in the words of Geth",
      answered(-32000, "the method pimlico_getUserOperationStatus does not exist/is not available"),
    ],
    [
      "is behind a server that says so in its own words",
      answered(-32501, "Not served: pimlico_getUserOperationStatus"),
    ],
  ] as const) {
    it.effect(`but it is lost after two minutes, as before, when the bundler ${what}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        yield* Effect.gen(function* () {
          const { clock, look } = yield* waiting(token);
          const looks = [yield* look];
          for (const _ of [1, 2, 3, 4]) {
            yield* clock.skip(TWO_MINUTES / 4);
            looks.push(yield* look);
          }
          assert.deepStrictEqual(looks, [...Array(4).fill("Pending"), "UnknownBatch"]);
        }).pipe(
          Effect.provide(Mine()),
          inAlto(() => refusal),
        );
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and not by one answer, when the machine slept since the last one", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const { clock, look } = yield* waiting(token);
        const looks = [yield* look, yield* look, yield* look];
        yield* clock.skip(5 * TWO_MINUTES);
        looks.push(yield* look, yield* look, yield* look);
        assert.deepStrictEqual(looks, [...Array(5).fill("Pending"), "UnknownBatch"]);
      }).pipe(
        Effect.provide(Mine()),
        inAlto(() => standing("not_found")),
      );
    }).pipe(Effect.provide(Manual)),
  );

  /**
   * The page of a payment that ran is opened again: it has the handle, and nothing else. Its Alto
   * has a status of the operation, and may have a receipt. The node does not show it: it is further
   * below than what is looked through.
   */
  const reopened = <A, E, R>(
    seen: (page: {
      readonly clock: ReturnType<typeof aheadOfTime>;
      readonly ran: Hash.Hash;
      readonly says: { status: string; transactionHash: Hash.Hash | null; hasReceipt: boolean };
      readonly look: ReturnType<typeof whatIsSaid>;
    }) => Effect.Effect<A, E, R>,
  ) =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { pending, ran } = yield* Effect.gen(function* () {
        const { pending } = yield* waiting(token);
        yield* bundled;
        const [receipt] = yield* Tx.wait(pending);
        return { pending, ran: receipt!.transactionHash };
      }).pipe(Effect.provide(Mine()));
      const says: Parameters<typeof seen>[0]["says"] = {
        status: "not_found",
        transactionHash: null,
        hasReceipt: false,
      };
      const alto = between((request) => (method, params) => {
        if (method === "pimlico_getUserOperationStatus") {
          const { status, transactionHash } = says;
          return Effect.succeed({ status, transactionHash });
        }
        const isKept = method === "eth_getUserOperationReceipt" && says.hasReceipt;
        return method.startsWith("eth_getUserOperation") && !isKept
          ? Effect.succeed(null)
          : request(method, params);
      });
      const clock = aheadOfTime();
      const unseen = betweenNode(
        (request) => (method, params) =>
          method === "eth_getLogs" ? Effect.succeed([]) : request(method, params),
      );
      yield* seen({ clock, ran, says, look: whatIsSaid(clock, pending) }).pipe(
        Effect.provide(Mine()),
        alto,
        unseen,
      );
    }).pipe(Effect.provide(Manual));
  const nowhere = `0x${"ab".repeat(32)}` as Hash.Hash;

  /** What a node answers to `eth_getLogs` at a look, from so many blocks below: what it has, or this. */
  type Logs = (look: number, blocks: bigint) => Effect.Effect<unknown, Transport.Error> | undefined;

  /**
   * A payment that ran `depth` blocks ago, a bundler that forgot it, and the logs of the node. The
   * page is opened again with what `stored` makes of the handle, and with the account `By`.
   */
  const forgotten = Effect.fnUntraced(function* ({
    logs = () => undefined,
    depth = 0,
    stored = (handle) => handle,
    By = Mine(),
  }: {
    logs?: Logs;
    depth?: number;
    stored?: (handle: Tx.Handle) => Tx.Handle;
    By?: ReturnType<typeof Mine>;
  } = {}) {
    const { token } = yield* setup;
    let isForgotten = false;
    let look = 0;
    const forgetting = between(
      (request) => (method, params) =>
        isForgotten && method.startsWith("eth_getUserOperation")
          ? Effect.succeed(null)
          : request(method, params),
    );
    const refusing = betweenNode((request) => (method, params) => {
      if (method !== "eth_getLogs" || !isForgotten) return request(method, params);
      const [{ fromBlock }] = params as unknown as [{ fromBlock: string }];
      return Effect.flatMap(
        request("eth_blockNumber", []),
        (head) => logs(look, BigInt(head as string) - BigInt(fromBlock)) ?? request(method, params),
      );
    });
    const clock = aheadOfTime();
    /** What ten minutes of looks at it say, each once. */
    const looks = (pending: Tx.Pending) =>
      Effect.gen(function* () {
        const said = new Set<string>();
        for (const index of Array(20).keys()) {
          look = index + 1;
          const one = yield* Effect.result(clock.provide(lookAt(pending)));
          said.add(
            Result.isSuccess(one)
              ? one.success._tag
              : `${one.failure._tag === "SignerError" ? one.failure.reason._tag : one.failure._tag}: ${one.failure.message}`,
          );
          yield* clock.skip(TWO_MINUTES / 4);
        }
        return [...said];
      });
    return yield* Effect.gen(function* () {
      const { pending } = yield* waiting(token);
      yield* bundled;
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      yield* Anvil.mine(depth);
      isForgotten = true;
      assert(pending._tag === "Handle");
      return {
        inSession: yield* looks(pending),
        opened: yield* looks(stored(pending)).pipe(Effect.provide(By)),
      };
    }).pipe(Effect.provide(Mine()), forgetting, refusing);
  });

  it.effect("and not when its page is opened again, and the bundler has forgotten it", () =>
    Effect.gen(function* () {
      const { inSession, opened } = yield* forgotten();
      assert.deepStrictEqual([inSession, opened], [["Included"], ["Included"]]);
    }).pipe(Effect.provide(Manual)),
  );

  const byHash = ({ kind, id, from, chainId }: Tx.Handle): Tx.Handle => ({
    _tag: "Handle",
    kind,
    id,
    from,
    chainId,
  });

  for (const [what, page] of [
    ["with a text that has its hash alone, as those of before", { stored: byHash }],
    [
      "with its hash in upper case, as an explorer may give it",
      {
        stored: (handle) => ({ ...handle, id: `0x${handle.id.slice(2).toUpperCase()}` }),
      },
    ],
    ["with another account of the same person", { By: Mine(1) }],
    ["with another account, and its hash alone", { By: Mine(1), stored: byHash }],
  ] as ReadonlyArray<readonly [string, Parameters<typeof forgotten>[0]]>) {
    it.effect(`and not when its page is opened again ${what}`, () =>
      Effect.gen(function* () {
        const { opened } = yield* forgotten({ depth: 500, ...page });
        assert.deepStrictEqual(opened, ["Included"]);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and not when its account went on to another entry point", () =>
    Effect.gen(function* () {
      const { token } = yield* delegatedChain("0.8");
      yield* delegatedChain("0.9");
      const At = (version: "0.8" | "0.9") =>
        SmartAccount.signer(SmartAccount.simple7702({ version })).pipe(
          Layer.provide(Signer.privateKey(key(0))),
        );
      let isForgotten = false;
      yield* Effect.gen(function* () {
        const pending = yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(giving(token, yield* funded));
          yield* bundled;
          return pending;
        }).pipe(Effect.provide(At("0.8")));
        // the nonces of the two entry points are apart: the one of 0.9 is used by another payment
        yield* Effect.gen(function* () {
          yield* Anvil.setCode(yield* Signer.address, "0x");
          for (const amount of [1n, 0n]) {
            const next = yield* Tx.submit(Token(token).transfer(bob, amount));
            yield* bundled;
            yield* Tx.wait(next);
          }
          isForgotten = true;
          assert.strictEqual(yield* statusOf(pending), "Included");
        }).pipe(Effect.provide(At("0.9")));
      }).pipe(
        between(
          (request) => (method, params) =>
            isForgotten && method.startsWith("eth_getUserOperation")
              ? Effect.succeed(null)
              : request(method, params),
        ),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [what, depth, first, logs] of [
    ["the node has no logs yet at the first look", 500, "Pending", (look) => look === 1 && []],
    ["the same, in one session, 100 blocks later", 100, "Pending", (look) => look === 1 && []],
    [
      "the first look for its logs takes too long",
      500,
      "Unknown",
      (look, blocks) => look === 1 && blocks > 100n && [-32000, "query timeout exceeded"],
    ],
    [
      "the node is a block behind at the first look",
      500,
      "Unknown",
      (look, blocks) => look === 1 && blocks > 100n && [-32000, "header not found"],
    ],
    [
      "the node takes no question about logs for two minutes",
      500,
      "Pending",
      (look) => look <= 5 && [-32600, "eth_getLogs is not for you"],
    ],
  ] as ReadonlyArray<
    readonly [
      string,
      number,
      string,
      (look: number, blocks: bigint) => false | readonly [] | readonly [number, string],
    ]
  >) {
    it.effect(`and not when ${what}: it is found once the node is well`, () =>
      Effect.gen(function* () {
        const { inSession, opened } = yield* forgotten({
          depth,
          logs: (look, blocks) => {
            const said = logs(look, blocks);
            if (said === false) return undefined;
            return said.length === 0 ? Effect.succeed([]) : answered(...said);
          },
        });
        assert.strictEqual(inSession.at(-1), "Included");
        assert.strictEqual(opened.at(-1), "Included");
        assert.isTrue(opened[0]!.startsWith(first), opened[0]);
      }).pipe(Effect.provide(Manual)),
    );
  }

  for (const [what, logs] of [
    ["has too many requests: HTTP 429", httpStatus(429)],
    ["has too many requests, and says so", answered(-32005, "Too many requests")],
    ["is restarted: HTTP 503", httpStatus(503)],
    ["does not answer", silence],
  ] as const) {
    it.effect(`and not because the node ${what}: each look fails, and says at what`, () =>
      Effect.gen(function* () {
        const { inSession, opened } = yield* forgotten({ logs: () => logs });
        for (const [said, ...others] of [inSession, opened]) {
          assert.match(said!, /^Unknown: .* 0x[0-9a-f]{64}, and .*: eth_getLogs failed with "/);
          assert.deepStrictEqual(others, []);
        }
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and is lost when the node never says it, with what it refuses", () =>
    Effect.gen(function* () {
      const refused = answered(-32600, "eth_getLogs is limited to a range of 10 blocks");
      const { inSession, opened } = yield* forgotten({ logs: () => refused });
      for (const [first, second, ...others] of [inSession, opened]) {
        assert.strictEqual(first, "Pending");
        assert.match(second!, /^UnknownBatch: .*: eth_getLogs failed with "eth_getLogs is limited/);
        assert.deepStrictEqual(others, []);
      }
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and not when Alto names the transaction it is in, though it has no receipt", () =>
    reopened(
      Effect.fnUntraced(function* ({ clock, ran, says, look }) {
        says.status = "included";
        // one that the node does not have yet
        says.transactionHash = nowhere;
        const looks = [yield* look];
        yield* clock.skip(TWO_MINUTES);
        looks.push(yield* look);
        says.transactionHash = ran;
        yield* clock.skip(TWO_MINUTES);
        // Alto had it: the two minutes started again
        looks.push(yield* look);
        yield* clock.skip(TWO_MINUTES);
        looks.push(yield* look);
        assert.deepStrictEqual(looks, ["Pending", "Pending", "Pending", "Included"]);
      }),
    ),
  );

  it.effect("and not at a look that finds it, though Alto gave it up", () =>
    reopened(
      Effect.fnUntraced(function* ({ clock, ran, says, look }) {
        says.status = "failed";
        says.transactionHash = nowhere;
        const looks = [yield* look];
        yield* clock.skip(TWO_MINUTES);
        looks.push(yield* look, yield* look);
        says.transactionHash = ran;
        looks.push(yield* look);
        assert.deepStrictEqual(looks, ["Pending", "Pending", "Pending", "Included"]);
      }),
    ),
  );

  it.effect("and the two minutes start again once it was seen in a block", () =>
    reopened(
      Effect.fnUntraced(function* ({ clock, says, look }) {
        const looks = [yield* look];
        yield* clock.skip(TWO_MINUTES);
        looks.push(yield* look, yield* look);
        says.hasReceipt = true;
        looks.push(yield* look);
        says.hasReceipt = false;
        looks.push(yield* look);
        const before = ["Pending", "Pending", "Pending"];
        assert.deepStrictEqual(looks, [...before, "Included", "Pending"]);
      }),
    ),
  );

  it.effect("and not when one of two bundlers behind one address does not have it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let asked = 0;
      const either = inAlto(() => standing(++asked % 2 === 0 ? "not_submitted" : "not_found"));
      yield* Effect.gen(function* () {
        const { clock, look } = yield* waiting(token);
        for (let seconds = 0; seconds < 600; seconds += 10) {
          assert.strictEqual(yield* look, "Pending");
          yield* clock.skip(10_000);
        }
        assert.isAtLeast(asked, 8);
      }).pipe(Effect.provide(Mine()), either);
    }).pipe(Effect.provide(Manual)),
  );

  /**
   * The bundler of the test is the second of a list. The first one was down as the program sent: it
   * knows no operation. What the second one is asked by hash is counted.
   */
  const second = (asked: { times: number }) => {
    const first = Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (method) => {
          if (method === "eth_chainId") return Effect.succeed("0x7a69");
          return method.startsWith("eth_getUserOperation")
            ? Effect.succeed(null)
            : answered(-32601, "Method not found");
        },
      }),
    );
    return <A, E, R>(program: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const { transport, fees } = yield* Bundler.Bundler;
        const counted = Transport.Transport.of({
          request: (method, params) => {
            if (method === "eth_getUserOperationByHash") asked.times += 1;
            return transport.request(method, params);
          },
        });
        const list = Transport.fallback([
          first,
          Transport.fromLayer(Layer.succeed(Transport.Transport)(counted)),
        ]);
        const built = yield* Layer.build(Bundler.layer(anvilChain.pipe(list), { fees }));
        return yield* Effect.provide(program, built);
      }).pipe(Effect.scoped);
  };

  for (const [what, says] of [
    ["the second of two bundlers has it", undefined],
    ["the second of two has it, and is an Alto", () => standing("not_submitted")],
  ] as const) {
    it.effect(`and not when ${what}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const asked = { times: 0 };
        const inPool = says === undefined ? <A>(program: A) => program : inAlto(says);
        yield* Effect.gen(function* () {
          const { clock, look } = yield* waiting(token);
          const looks = [yield* look];
          yield* clock.skip(TWO_MINUTES / 4);
          looks.push(yield* look);
          // in the first minute nobody else is asked
          assert.strictEqual(asked.times, 0);
          for (const _ of Array(12)) {
            yield* clock.skip(TWO_MINUTES / 4);
            looks.push(yield* look);
          }
          assert.deepStrictEqual(looks, Array(14).fill("Pending"));
          assert.isAtLeast(asked.times, 4);
          yield* bundled;
          assert.strictEqual(yield* look, "Included");
        }).pipe(Effect.provide(Mine()), second(asked), inPool);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("but it is lost when neither of two bundlers has it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const { look, twice } = yield* waiting(token);
        const looks = [...(yield* twice), yield* look, yield* look, yield* look];
        assert.deepStrictEqual(looks, [...Array(4).fill("Pending"), "UnknownBatch"]);
      }).pipe(
        Effect.provide(Mine()),
        second({ times: 0 }),
        inAlto(() => standing("not_found")),
      );
    }).pipe(Effect.provide(Manual)),
  );

  // answers that nobody asks again after: each pause would be a real one
  for (const [why, broken] of [
    ["fails", answered(-32603, "Internal error")],
    ["lets nobody in: HTTP 401", httpStatus(401)],
    ["is no longer paid for: HTTP 402", httpStatus(402)],
    ["refuses everybody: HTTP 403", httpStatus(403)],
  ] as const) {
    it.effect(`and when the second of two took it, and then ${why}: a look fails with why`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const silent = between((request) => (method, params) => {
          const isAsked = method === "eth_getUserOperationByHash";
          return isAsked || method === "pimlico_getUserOperationStatus"
            ? broken
            : request(method, params);
        });
        yield* Effect.gen(function* () {
          const { look, twice } = yield* waiting(token);
          const looks = [...(yield* twice), yield* look, yield* look, yield* look];
          assert.deepStrictEqual(looks, ["Pending", "Pending", "Unknown", "Unknown", "Unknown"]);
          // it has it all the same, and Bob is paid
          yield* bundled;
          assert.strictEqual(yield* look, "Included");
        }).pipe(Effect.provide(Mine()), second({ times: 0 }), silent);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("nor when somebody else who looks finds it before an answer that was slow", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const slow = yield* Deferred.make<void>();
      let asked = 0;
      const alto = inAlto(() =>
        ++asked === 1
          ? Effect.andThen(Deferred.await(slow), standing("not_found"))
          : standing("not_submitted"),
      );
      yield* Effect.gen(function* () {
        const { look, twice } = yield* waiting(token);
        yield* twice;
        const first = yield* Effect.forkChild(look);
        yield* eventually(() => asked === 1);
        const second = yield* look;
        yield* Deferred.succeed(slow, undefined);
        assert.deepStrictEqual([yield* Fiber.join(first), second], ["Pending", "Pending"]);
      }).pipe(Effect.provide(Mine()), alto);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect(
    "and when Alto does not say for a minute, its wait fails with why: it is not lost",
    () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let looks = 0;
        const counted = between((request) => (method, params) => {
          if (method === "eth_getUserOperationByHash") looks += 1;
          return request(method, params);
        });
        yield* Effect.gen(function* () {
          const { clock, pending } = yield* waiting(token);
          const wait = yield* Effect.forkChild(
            clock.provide(quickly(Effect.flip(Tx.wait(pending)))),
          );
          // it looks at each block
          const again = Effect.gen(function* () {
            const before = looks;
            yield* Chain.mine();
            yield* eventually(() => looks > before || wait.pollUnsafe() !== undefined);
          });
          yield* eventually(() => looks > 0);
          yield* clock.skip(TWO_MINUTES / 2);
          for (const _ of [1, 2, 3, 4]) yield* again;
          assert.isUndefined(wait.pollUnsafe());
          yield* clock.skip(TWO_MINUTES / 2);
          while (wait.pollUnsafe() === undefined) yield* again;
          const error = yield* Fiber.join(wait);
          assert(error._tag === "SignerError");
          assert.deepStrictEqual(
            [error.reason._tag, error.message],
            ["Unknown", "Too many requests"],
          );
          yield* bundled;
          assert.lengthOf(yield* Tx.wait(pending), 1);
        }).pipe(
          Effect.provide(Mine()),
          counted,
          inAlto(() => answered(-32005, "Too many requests")),
        );
      }).pipe(Effect.provide(Manual)),
  );

  it.effect("and never, while the bundler names a transaction that the node does not have", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const clock = aheadOfTime();
      const node = yield* Transport.Transport;
      let before: string | undefined;
      const late = betweenNode((request) => (method, params) => {
        if (before === undefined) return request(method, params);
        if (method === "eth_getTransactionReceipt") return Effect.succeed(null);
        const [call] = params as readonly [unknown];
        return request(method, method === "eth_call" ? [call, before] : params);
      });
      // it says which transaction has the operation, and does not keep the operation itself
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationByHash" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const block = (yield* node.request("eth_blockNumber", [])) as string;
        const pending = yield* Tx.submit(pay);
        yield* arrived(token);
        before = block;
        const look = clock.provide(statusOf(pending));
        const looks = [yield* look, yield* look];
        yield* clock.skip(2 * TWO_MINUTES);
        looks.push(yield* look, yield* look);
        assert.deepStrictEqual(looks, Array(4).fill("Pending"));
        before = undefined;
        assert.strictEqual(yield* look, "Included");
      }).pipe(Effect.provide(Mine()), late, forgetting);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  // It was not given to the bundler in any of these, and each says so.
  for (const [code, message] of [
    [-32500, "AA23 reverted"],
    [-32501, "AA33 reverted"],
    [-32502, "account uses banned opcode: SELFBALANCE"],
    [-32503, "expires too soon"],
    [-32504, "paymaster throttled or banned"],
    [-32505, "entity stake too low"],
    [-32506, "unsupported aggregator"],
    [-32507, "Invalid account signature"],
    [-32508, "Paymaster balance too low"],
    [-32521, "execution reverted"],
    [-32600, "Invalid request"],
    [-32601, "Method not found"],
    [-32602, "Invalid params"],
    [-32700, "Parse error"],
    [-32000, "precheck failed: something new"],
    [-32000, "precheck failed: UO's maximum cost is 3 but must be at most 2"],
    [-32603, "simulation failed: AA21 didn't pay prefund"],
  ] as const) {
    it.effect(`and never, when the bundler refuses it with ${code}: ${message}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let sent = 0;
        const refusing = between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation" && ++sent > 1
              ? answered(code, message)
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const error = yield* Effect.flip(Tx.submit(pay));
          assert.include(["SignerError", "RpcError"], error._tag);
          assert.include("message" in error ? error.message : "", message);
          assert.strictEqual(sent, 2);
        }).pipe(Effect.provide(Mine()), refusing, Effect.provide(TestBundler.layer()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
      }),
    );
  }

  it.effect("with the functions one at a time too", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const account = yield* SmartAccount.coinbase();
        const signed = yield* UserOperation.sign(
          account,
          yield* UserOperation.prepare(account, [pay]),
        );
        const hash = yield* UserOperation.hash(signed, {
          entryPoint: account.entryPoint,
          chainId: anvilChain.id,
        });
        const breaking = between(
          (request) => (method, params) =>
            method === "eth_sendUserOperation"
              ? Effect.andThen(request(method, params), answered(-32603, "Internal error"))
              : request(method, params),
        );
        const send = sentTo(account.entryPoint, signed);
        assert.strictEqual(yield* breaking(send), hash);
        yield* arrived(token);
        // it ran: it is refused to who sends it again, and that is no failure
        assert.strictEqual(yield* send, hash);
        const other = yield* UserOperation.sign(account, { ...signed, callGasLimit: 99_999n });
        const refused = yield* Effect.flip(sentTo(account.entryPoint, other));
        assert.strictEqual(
          refused._tag === "UserOperationRefused" ? refused.reason._tag : refused._tag,
          "Nonce",
        );
      }).pipe(
        Effect.provide(Mine()),
        Effect.provide(Signer.privateKey(key(0))),
        Effect.provide(TestBundler.layer()),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );
});

anvil("A send that is cut while the bundler has its operation", (it) => {
  /** A bundler that does not answer while it is mute: it took the operation, or never got it. */
  const muted = (arrives = true) => {
    const says = { isMute: true, taken: 0, hash: "" };
    const provide = between((request) => (method, params) => {
      if (method !== "eth_sendUserOperation") return request(method, params);
      const answer = arrives || !says.isMute ? request(method, params) : Effect.succeed("");
      return Effect.tap(answer, (hash) => {
        says.taken += 1;
        if (!says.isMute) return Effect.void;
        says.hash = hash as string;
        return Effect.never;
      });
    });
    return { says, provide };
  };

  /** Begins a send, and cuts it once the bundler has its operation. */
  const cut = Effect.fnUntraced(function* (
    calls: Parameters<typeof Tx.submit>[0],
    taken: () => boolean,
  ) {
    const send = yield* Effect.forkChild(Tx.submit(calls as never));
    yield* eventually(taken);
    yield* Fiber.interrupt(send);
  });

  it.effect("does not hold the next one, which goes beside it: both run", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      const { said, layer } = warnings();
      const mute = muted();
      yield* Effect.gen(function* () {
        yield* deployed();
        yield* funded;
        const mint = Token(token).mint(bob, 4n);
        yield* cut(mint, () => mute.says.taken === 1).pipe(Effect.provide(layer));
        mute.says.isMute = false;
        const next = yield* Tx.submit(Token(token).mint(bob, 1n));
        yield* bundled;
        yield* Tx.wait(next);
      }).pipe(Effect.provide(Mine()), mute.provide, provide);
      assert.strictEqual(operations.length, 2);
      assert.notStrictEqual(operations[1]!.nonce, operations[0]!.nonce);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      assert.lengthOf(said, 1);
      assert.match(said[0]!, /the operation 0x[0-9a-f]{64} is on its way \(the send was cut\)/);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [name, arrives] of [
    ["the bundler has it", true],
    ["it never arrived, and it is sent again", false],
  ] as const) {
    it.effect(`and has a \`pending\` when it was the first and ran out of time: ${name}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const mute = muted(arrives);
        yield* Effect.gen(function* () {
          const pay = giving(token, yield* funded);
          // the bundler was given the operation, and says nothing
          const lost = yield* Tx.send(pay, { timeout: "1 hour" }).pipe(
            Effect.flip,
            overOnce(() => mute.says.taken === 1),
          );
          assert.instanceOf(lost, Tx.Lost);
          const pending = lost.pending as Tx.Handle;
          assert.strictEqual(pending._tag, "Handle");
          mute.says.isMute = false;
          if (!arrives) yield* UserOperation.send(pending);
          yield* bundled;
          yield* Tx.wait(pending);
        }).pipe(Effect.provide(Mine()), mute.provide, quickly);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  for (const { whose, setup, App, isFirst, notYet } of newcomers) {
    it.effect(`and runs no more when it was the first of ${whose}, and never left`, () =>
      Effect.gen(function* () {
        const token = yield* setup;
        const { operations, provide } = recorded();
        const mute = muted(false);
        yield* Effect.gen(function* () {
          const pay = giving(token, yield* funded);
          yield* cut(pay, () => mute.says.taken === 1);
          mute.says.isMute = false;
          // the person is told that it took too long, and pays again
          yield* Tx.send(pay);
        }).pipe(Effect.provide(App()), mute.provide, provide);
        assert.deepStrictEqual(
          operations.map(({ nonce }) => nonce),
          ["0x0"],
        );
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(TestBundler.layer())),
    );

    it.effect(`and is waited for, when it was the first of ${whose} and the bundler has it`, () =>
      Effect.gen(function* () {
        const token = yield* setup;
        const { operations, lookedFor, provide } = recorded();
        const mute = muted();
        yield* Effect.gen(function* () {
          const me = yield* funded;
          yield* cut(giving(token, me), () => mute.says.taken === 1);
          mute.says.isMute = false;
          const next = yield* Effect.forkChild(Tx.submit(giving(token, me, 1n)));
          yield* lookedFor({ id: mute.says.hash } as Tx.Handle);
          // it has the nonce of the first, which the bundler has: it was refused
          assert.deepStrictEqual(
            operations.map(({ nonce }) => nonce),
            ["0x0", "0x0"],
          );
          yield* bundled;
          const pending = yield* Fiber.join(next);
          yield* bundled;
          yield* Tx.wait(pending);
        }).pipe(Effect.provide(App()), mute.provide, provide, quickly);
        assert.deepStrictEqual(operations.map(isFirst), [true, true, false]);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }).pipe(Effect.provide(Manual)),
    );

    it.effect(`and the next one of ${whose} is not sent, when the first waits two minutes`, () =>
      Effect.gen(function* () {
        const token = yield* setup;
        const mute = muted();
        yield* Effect.gen(function* () {
          const me = yield* funded;
          yield* cut(giving(token, me), () => mute.says.taken === 1);
          mute.says.isMute = false;
          const error = yield* Effect.flip(jump(Tx.submit(giving(token, me, 1n))));
          assert.strictEqual(
            error.message,
            `The account ${me} ${notYet}: its first operation, ${mute.says.hash}, is still on its way after two minutes. This one was not sent. Wait for that one with Tx.wait, then send it again`,
          );
          yield* bundled;
        }).pipe(Effect.provide(App()), mute.provide);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );

    it.effect(`and the next one of ${whose} takes its place, once the first is lost`, () =>
      Effect.gen(function* () {
        const token = yield* setup;
        const { operations, provide } = recorded();
        const mute = muted(false);
        let isHeld = true;
        yield* Effect.gen(function* () {
          const pay = giving(token, yield* funded);
          yield* cut(pay, () => mute.says.taken === 1);
          mute.says.isMute = false;
          const refused = Effect.flip(Tx.submit(pay));
          const [early, late] = yield* jump(Effect.all([refused, refused]));
          assert.match(
            early.message,
            /is still on its way after two minutes\. This one was not sent/,
          );
          assert.match(late.message, /nobody can say whether its first .*, and was not sent$/);
          isHeld = false;
          const pending = yield* Tx.submit(pay);
          yield* bundled;
          yield* Tx.wait(pending);
        }).pipe(
          Effect.provide(App()),
          mute.provide,
          between(
            (request) => (method, params) =>
              method === "eth_sendUserOperation" && isHeld
                ? answered(-32500, "AA25 invalid account nonce: another one is waiting")
                : request(method, params),
          ),
          provide,
        );
        assert.lengthOf(operations, 1);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and is not waited for any more, once another program took its nonce", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { lookedFor, provide } = recorded();
      const mute = muted();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* cut(giving(token, me), () => mute.says.taken === 1);
        mute.says.isMute = false;
        const next = yield* Effect.forkChild(Tx.submit(giving(token, me, 1n)));
        yield* lookedFor({ id: mute.says.hash } as Tx.Handle);
        yield* Tx.send(giving(token, me, 2n)).pipe(Effect.provide(Owned()));
        const pending = yield* Fiber.join(next);
        yield* bundled;
        yield* Tx.wait(pending);
      }).pipe(Effect.provide(Mine()), mute.provide, provide, quickly);
      // the one that was cut never runs
      assert.strictEqual(yield* Token(token).balanceOf(bob), 3n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and is waited for once: not again after it ran, and its key took the code back", () =>
    Effect.gen(function* () {
      const { token } = yield* delegatedChain();
      const mute = muted();
      const { layer } = warnings();
      let refused = 0;
      const refusing = between((request) => (method, params) => {
        if (method !== "eth_sendUserOperation" || mute.says.isMute) return request(method, params);
        refused += 1;
        return answered(-32500, "AA25 invalid account nonce: another one is waiting");
      });
      yield* Effect.gen(function* () {
        const me = yield* funded;
        yield* cut(giving(token, me), () => mute.says.taken === 1);
        yield* bundled;
        yield* Delegation.revoke.pipe(Effect.provide(Signer.privateKey(key(0))));
        mute.says.isMute = false;
        // the bundler has one of another program with this nonce, and nobody can say so
        const pending = yield* Tx.submit(giving(token, me, 1n));
        assert.strictEqual(pending._tag, "Handle");
      }).pipe(Effect.provide(OfKey()), refusing, mute.provide, Effect.provide(layer));
      assert.strictEqual(refused, 2);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and leaves its nonce to the next one when the bundler was not given it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const { operations, provide } = recorded();
      let isBusy = true;
      let asked = 0;
      yield* Effect.gen(function* () {
        yield* deployed();
        yield* funded;
        const mint = Token(token).mint(bob, 4n);
        yield* cut(mint, () => asked > 1);
        isBusy = false;
        // the calls are free to be sent again: nothing of the first send runs
        yield* Tx.send(mint);
      }).pipe(
        Effect.provide(Mine()),
        between((request) => (method, params) => {
          if (method !== "eth_sendUserOperation" || !isBusy) return request(method, params);
          asked += 1;
          return httpStatus(429);
        }),
        provide,
        Effect.provide(TestBundler.layer()),
      );
      assert.deepStrictEqual(
        operations.map(({ nonce }) => nonce),
        ["0x0"],
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }),
  );
});

anvil("UserOperation.send, for an operation whose nonce another one used", (it) => {
  /** Two operations with one nonce. The first one runs, and so many blocks pass. */
  const overtaken = Effect.fnUntraced(function* (blocks: number) {
    const { token } = yield* setup;
    const node = yield* Transport.Transport;
    return yield* Effect.gen(function* () {
      const { pay } = yield* ready(token);
      const account = yield* SmartAccount.coinbase();
      const unsigned = yield* UserOperation.prepare(account, [pay]);
      const late = yield* UserOperation.sign(account, { ...unsigned, callGasLimit: 99_999n });
      yield* Tx.send(pay);
      yield* node.request("anvil_mine", [`0x${blocks.toString(16)}`]);
      return sentTo(account.entryPoint, late);
    }).pipe(Effect.provide(Mine()), Effect.provide(Signer.privateKey(key(0))));
  });

  /** The first blocks its events are looked for in, and the head it was looked for at. */
  const ranges = (refuses = 0n) => {
    const from: Array<bigint> = [];
    const provide = betweenNode((request) => (method, params) => {
      if (method !== "eth_getLogs") return request(method, params);
      const [{ fromBlock }] = params as unknown as [{ fromBlock: string }];
      return Effect.flatMap(request("eth_blockNumber", []), (head) => {
        const blocks = BigInt(head as string) - BigInt(fromBlock);
        from.push(blocks);
        return refuses > 0n && blocks > refuses
          ? answered(-32600, "eth_getLogs is limited to a range of 1,000 blocks")
          : request(method, params);
      });
    });
    return { from, provide };
  };

  for (const [blocks, looks] of [
    [10, [64n]],
    [500, [64n, 1_000n]],
    [5_000, [64n, 1_000n, 10_000n]],
  ] as const) {
    it.effect(`fails, and gives no hash, ${blocks} blocks later`, () =>
      Effect.gen(function* () {
        const send = yield* overtaken(blocks);
        const { from, provide } = ranges();
        const refused = yield* Effect.flip(provide(send));
        assert(refused._tag === "UserOperationRefused");
        assert.strictEqual(refused.reason._tag, "Nonce");
        assert.strictEqual(from.length, looks.length);
        // the last one starts at the first block of the chain
        assert.deepStrictEqual(from.slice(0, -1), looks.slice(0, -1));
      }).pipe(Effect.provide(TestBundler.layer())),
    );
  }

  it.effect("gives its hash when the node does not say who used it, and asks no further", () =>
    Effect.gen(function* () {
      const send = yield* overtaken(5_000);
      const { from, provide } = ranges(500n);
      const { said, layer } = warnings();
      const hash = yield* provide(send).pipe(Effect.provide(layer));
      assert.match(hash, /^0x[0-9a-f]{64}$/);
      assert.lengthOf(said, 1);
      assert.match(said[0]!, /AA25.*eth_getLogs failed with "eth_getLogs is limited/);
      assert.deepStrictEqual(from, [64n, 1_000n]);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});

anvil("An operation is dropped when the chain proves it", (it) => {
  /** The bundler has no receipt, and the node finds no log, while `behind` says so. */
  const late = (behind: () => boolean) => {
    const bundler = between(
      (request) => (method, params) =>
        method === "eth_getUserOperationReceipt" && behind()
          ? Effect.succeed(null)
          : request(method, params),
    );
    const node = betweenNode(
      (request) => (method, params) =>
        method === "eth_getLogs" && behind() ? Effect.succeed([]) : request(method, params),
    );
    return <A, E, R>(effect: Effect.Effect<A, E, R>) => node(bundler(effect));
  };

  it.effect("and not because its logs come after its nonce", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let behind = false;
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* Tx.submit(pay);
        yield* arrived(token);
        behind = true;
        const looks = [1, 2, 3, 4].map(() => statusOf(pending));
        assert.deepStrictEqual(yield* Effect.all(looks), Array(4).fill("Pending"));
        behind = false;
        assert.strictEqual(yield* statusOf(pending), "Included");
      }).pipe(
        Effect.provide(Mine()),
        late(() => behind),
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("nor because the node refuses to look through so many blocks", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let late = false;
      const limited = betweenNode(
        (request) => (method, params) =>
          method === "eth_getLogs"
            ? answered(-32600, "eth_getLogs is limited to a range of 10 blocks")
            : request(method, params),
      );
      const slow = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationReceipt" && late
            ? Effect.succeed(null)
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* Tx.submit(pay);
        yield* arrived(token);
        // it is in a block, and the bundler does not say so yet
        late = true;
        const looks = [1, 2, 3, 4].map(() => statusOf(pending));
        assert.deepStrictEqual(yield* Effect.all(looks), Array(4).fill("Pending"));
        late = false;
        assert.strictEqual(yield* statusOf(pending), "Included");
      }).pipe(Effect.provide(Mine()), limited, slow);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("and each look is from 64 blocks below where it was given: its logs may be late", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const head = Effect.map(node.request("eth_blockNumber", []), (block) =>
        BigInt(block as string),
      );
      const from: Array<bigint> = [];
      const looking = betweenNode((request) => (method, params) => {
        if (method === "eth_getLogs") {
          from.push(BigInt((params as unknown as [{ fromBlock: string }])[0].fromBlock));
        }
        return request(method, params);
      });
      yield* node.request("anvil_mine", ["0x64"]);
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        // in its block before the wait looks: a look that finds the block halfway reads the logs too
        yield* bundled;
        yield* Tx.wait(first);
        const given = yield* head;
        const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
        // used by hand: no event ever says by whom
        yield* incrementNonce(me);
        for (let look = 0; look < 3; look++) {
          yield* node.request("anvil_mine", ["0xc8"]);
          assert.strictEqual(yield* statusOf(pending), "Pending");
        }
        assert.deepStrictEqual(from, Array(3).fill(given - 64n));
      }).pipe(Effect.provide(Mine()), looking);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [name, removed] of [
    ["one of a block that is gone, and says so", true],
    ["one of another operation with its nonce, beside its own", undefined],
  ] as const) {
    it.effect(`nor because the node gives a log too many: ${name}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        let late = false;
        const stale = betweenNode((request) => (method, params) => {
          if (method !== "eth_getLogs") return request(method, params);
          return Effect.map(request(method, params), (logs) => {
            const all = logs as ReadonlyArray<{ readonly topics: ReadonlyArray<string> }>;
            const { topics, ...own } = all.at(-1)!;
            const other = Hash.keccak256Utf8("another operation");
            const gone = {
              ...own,
              topics: [topics[0], other, ...topics.slice(2)],
              transactionHash: Hash.keccak256Utf8("another bundle"),
              ...(removed && { removed }),
            };
            // alone when it says that it is gone: nothing is known then
            return removed ? [gone] : [gone, ...all];
          });
        });
        const slow = between(
          (request) => (method, params) =>
            method === "eth_getUserOperationReceipt" && late
              ? Effect.succeed(null)
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const { pay } = yield* ready(token);
          const pending = yield* Tx.submit(pay);
          yield* arrived(token);
          late = true;
          assert.strictEqual(yield* statusOf(pending), removed ? "Pending" : "Included");
        }).pipe(Effect.provide(Mine()), stale, slow);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(TestBundler.layer())),
    );
  }

  it.effect("nor because two waits look at once", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      let behind = false;
      let looks = 0;
      const counted = betweenNode(
        (request) => (method, params) =>
          Effect.tap(request(method, params), () =>
            Effect.sync(() => {
              if (behind && method === "eth_getLogs") looks += 1;
            }),
          ),
      );
      yield* Effect.gen(function* () {
        const { pay } = yield* ready(token);
        const pending = yield* Tx.submit(pay);
        behind = true;
        const wait = Tx.wait(pending);
        const caughtUp = Effect.sync(() => {
          behind = false;
        });
        yield* Effect.all(
          [
            wait,
            wait,
            // both found nothing, and a wait looks again at each block
            Effect.sleep("5 millis").pipe(
              Effect.repeat({ until: () => looks >= 2 }),
              Effect.andThen(caughtUp),
              Effect.andThen(node.request("anvil_mine", ["0x1"])),
            ),
          ],
          { concurrency: "unbounded" },
        );
      }).pipe(
        Effect.provide(Mine()),
        counted,
        late(() => behind),
      );
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("nor because a reorganization put it in a block below", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const mine = (blocks: number) => node.request("anvil_mine", [`0x${blocks.toString(16)}`]);
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationReceipt" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        yield* TestBundler.bundle;
        yield* Tx.wait(first);
        yield* mine(5);
        const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
        yield* node.request("anvil_rollback", [3]);
        yield* TestBundler.bundle;
        yield* mine(5);
        assert.strictEqual(yield* statusOf(pending), "Included");
      }).pipe(Effect.provide(Mine()), forgetting);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  /** The same account in another program, whose operations have nonces of their own. */
  const Elsewhere = SmartAccount.signer(SmartAccount.coinbase(), { firstNonceKey: 1_000n }).pipe(
    Layer.provide([Signer.privateKey(key(0)), TestBundler.layer()]),
  );

  /** The first operation of an account that another program then deploys, and what that one is in. */
  const overtakenBy = Effect.fnUntraced(function* (
    token: Address.Address,
    Other: typeof Elsewhere,
    before: Effect.Effect<unknown, Transport.Error, Transport.Transport> = Effect.void,
  ) {
    const me = yield* funded;
    const pending = yield* Tx.submit(giving(token, me));
    yield* before;
    const [other] = yield* Tx.send(giving(token, me, 1n)).pipe(Effect.provide(Other));
    return { pending, replacedBy: other!.transactionHash };
  });

  for (const [did, isThere, Other] of [
    ["used its nonce", true, Owned()],
    ["deployed its account", false, Elsewhere],
  ] as const) {
    /** An operation, and the transaction of the other one, after older ones that are no reason. */
    const overtaken = Effect.fnUntraced(function* (token: Address.Address) {
      yield* Effect.flatMap(funded, (someone) => Tx.send(giving(token, someone, 0n))).pipe(
        Effect.provide(Owned(1)),
      );
      const me = yield* funded;
      if (isThere) yield* Tx.send(giving(token, me, 0n)).pipe(Effect.provide(Owned()));
      const pending = yield* Tx.submit(giving(token, me));
      const [other] = yield* Tx.send(giving(token, me, 1n)).pipe(Effect.provide(Other));
      return { pending, replacedBy: other!.transactionHash };
    });

    it.effect(`when another one ${did}: at the first look, and at each`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        yield* Effect.gen(function* () {
          const { pending, replacedBy } = yield* overtaken(token);
          const dropped = { _tag: "Dropped", replacedBy } as const;
          const looks = [1, 2, 3].map(() => lookAt(pending));
          assert.deepStrictEqual(yield* Effect.all(looks), [dropped, dropped, dropped]);
          for (const _ of [1, 2]) {
            const error = yield* onceReplaced(Effect.flip(Tx.wait(pending)));
            assert.instanceOf(error, Tx.Dropped);
            assert.strictEqual(error.replacedBy, replacedBy);
          }
        }).pipe(Effect.provide(Mine()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
      }).pipe(Effect.provide(Manual)),
    );

    it.effect(`and not before the one that ${did} is as deep as asked: a reorg may undo it`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const node = yield* Transport.Transport;
        const clock = aheadOfTime();
        yield* Effect.gen(function* () {
          const { pending } = yield* overtaken(token);
          assert.strictEqual(yield* statusOf(pending), "Dropped");
          const waiting = yield* Tx.wait(pending, { confirmations: 3 }).pipe(
            quickly,
            clock.provide,
            Effect.forkChild({ startImmediately: true }),
          );
          yield* aLook;
          yield* clock.skip(2 * FIFTEEN_SECONDS);
          yield* Chain.mine();
          yield* aLook;
          assert.isUndefined(waiting.pollUnsafe());
          // the other one is in no block any more, and the bundler still has this one
          yield* node.request("anvil_rollback", [2]);
          assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
          yield* bundled;
          yield* Chain.mine(3);
          assert.lengthOf(yield* Fiber.join(waiting), 1);
        }).pipe(Effect.provide(Mine()));
        assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and not when its nonce was used by hand, which says nothing of who did", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const first = yield* Tx.submit(giving(token, me, 0n));
        yield* TestBundler.bundle;
        yield* Tx.wait(first);
        const pending = yield* Tx.submit(Token(token).transfer(bob, 4n));
        yield* incrementNonce(me);
        assert.strictEqual(yield* statusOf(pending), "Pending");
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("when its account is there, and nobody says who deployed it: 10 blocks later", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const clock = aheadOfTime();
      // a bundler does not keep what the entry point refuses
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationByHash" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        const look = clock.provide(lookAt(pending));
        yield* deployed();
        for (let block = 0; block < 10; block++) {
          assert.deepStrictEqual(yield* look, { _tag: "Pending" });
          yield* clock.skip(TWO_MINUTES);
          yield* Chain.mine();
        }
        for (const _ of [1, 2]) assert.deepStrictEqual(yield* look, { _tag: "Dropped" });
        const error = yield* onceReplaced(Effect.flip(Tx.wait(pending)));
        assert.instanceOf(error, Tx.Dropped);
        assert.isUndefined(error.replacedBy);
      }).pipe(Effect.provide(Mine()), forgetting);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 0n);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("whose node refuses the logs: nobody says who deployed it, so 10 blocks later", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const limited = betweenNode(
        (request) => (method, params) =>
          method === "eth_getLogs"
            ? answered(-32600, "eth_getLogs is limited to a range of 10 blocks")
            : request(method, params),
      );
      yield* Effect.gen(function* () {
        const { pending } = yield* overtakenBy(token, Elsewhere);
        yield* Chain.mine(9);
        assert.strictEqual(yield* statusOf(pending), "Pending");
        yield* Chain.mine();
        assert.deepStrictEqual(yield* lookAt(pending), { _tag: "Dropped" });
      }).pipe(Effect.provide(Mine()), limited);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("whose account was deployed in a block below, after a reorg: with what did it", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      yield* Effect.gen(function* () {
        yield* funded;
        yield* Chain.mine(5);
        const { pending, replacedBy } = yield* overtakenBy(
          token,
          Elsewhere,
          node.request("anvil_rollback", [3]),
        );
        yield* Chain.mine(5);
        assert.deepStrictEqual(yield* lookAt(pending), { _tag: "Dropped", replacedBy });
      }).pipe(Effect.provide(Mine()));
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("and not by one of a block that is gone, and says so", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const stale = betweenNode((request) => (method, params) => {
        if (method !== "eth_getLogs") return request(method, params);
        return Effect.map(request(method, params), (logs) =>
          (logs as ReadonlyArray<object>).map((log) => ({ ...log, removed: true })),
        );
      });
      yield* Effect.gen(function* () {
        const { pending } = yield* overtakenBy(token, Elsewhere);
        assert.strictEqual(yield* statusOf(pending), "Pending");
      }).pipe(Effect.provide(Mine()), stale);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("a bundler that forgot it has two minutes again once that account is gone", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      const clock = aheadOfTime();
      const forgetting = between(
        (request) => (method, params) =>
          method === "eth_getUserOperationByHash" ? Effect.succeed(null) : request(method, params),
      );
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        const look = Effect.map(clock.provide(lookAt(pending)), ({ _tag }) => _tag);
        const looks = [yield* look, yield* look];
        yield* deployed();
        looks.push(yield* look);
        yield* clock.skip(2 * TWO_MINUTES);
        yield* node.request("anvil_rollback", [1]);
        looks.push(yield* look);
        assert.deepStrictEqual(looks, Array(4).fill("Pending"));
      }).pipe(Effect.provide(Mine()), forgetting);
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("the next one looks for the account again, and at another series of nonces", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const asked: Array<string> = [];
      const heard = betweenNode((request) => (method, params) => {
        if (method === "eth_getCode" || method === "eth_call") asked.push(method);
        return request(method, params);
      });
      yield* Effect.gen(function* () {
        const { pending } = yield* overtakenBy(token, Elsewhere);
        assert.strictEqual(yield* statusOf(pending), "Dropped");
        asked.length = 0;
        yield* Tx.submit(Token(token).mint(bob, 1n));
        // once each: a reorg may take that account away, and nobody used the nonce of the first one
        assert.deepStrictEqual(asked, ["eth_getCode", "eth_call"]);
      }).pipe(Effect.provide(Mine()), heard);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [when, looksAgain] of [
    ["its wait is over", false],
    ["somebody looks at it again", true],
  ] as const) {
    it.effect(`the next one runs when a reorg undid the first, and ${when}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const node = yield* Transport.Transport;
        const { operations, provide } = recorded();
        const mint = Tx.submit(Token(token).mint(bob, 1n));
        yield* Effect.gen(function* () {
          const first = yield* Tx.submit(giving(token, yield* funded));
          yield* bundled;
          yield* Tx.wait(first);
          yield* node.request("anvil_rollback", [1]);
          // somebody else deploys the account: the first one can never run
          yield* deployed();
          if (looksAgain) {
            yield* Chain.mine(10);
            assert.strictEqual(yield* statusOf(first), "Dropped");
          }
          for (const _ of [1, 2]) {
            const next = yield* mint;
            yield* bundled;
            yield* Tx.wait(next);
          }
          // the first nonce of another key, and the one after it
          assert.deepStrictEqual(
            operations.map(({ nonce }) => BigInt(nonce)),
            [0n, 1n << 64n, (1n << 64n) + 1n],
          );
        }).pipe(Effect.provide(Mine()), provide);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 2n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("the next one runs when a reorg undid a later one, and nobody sends that again", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      yield* Effect.gen(function* () {
        const me = yield* funded;
        for (const calls of [giving(token, me, 0n), Token(token).transfer(bob, 4n)]) {
          const pending = yield* Tx.submit(calls);
          yield* bundled;
          yield* Tx.wait(pending);
        }
        yield* node.request("anvil_rollback", [1]);
        yield* Chain.mine();
        const next = yield* Tx.submit(Token(token).transfer(bob, 1n));
        yield* bundled;
        assert.lengthOf(yield* Tx.wait(next), 1);
      }).pipe(Effect.provide(Mine()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 1n);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [why, isFarBehind] of [
    ["a reorg took the first one out, and it may be back", false],
    ["the node is far behind, and does not have the first one yet", true],
  ] as const) {
    it.effect(`one already sent behind it waits for as long as the bundler has it: ${why}`, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const node = yield* Transport.Transport;
        const clock = aheadOfTime();
        const { operations, provide } = recorded();
        let last: unknown;
        const stopped = betweenNode((request) => (method, params) => {
          if (last === undefined) return request(method, params);
          if (method === "eth_blockNumber") return Effect.succeed(last);
          const [call] = params as readonly [unknown];
          return request(method, method === "eth_call" ? [call, last] : params);
        });
        const { transport } = yield* Bundler.Bundler;
        const again = (index: number) =>
          transport.request("eth_sendUserOperation", [operations[index], EntryPoint.v06.address]);
        yield* Effect.gen(function* () {
          const me = yield* funded;
          let before: unknown;
          for (const amount of [0n, 1n]) {
            before = yield* node.request("eth_blockNumber", []);
            const first = yield* Tx.submit(giving(token, me, amount));
            yield* bundled;
            yield* Tx.wait(first);
          }
          const behind = yield* Tx.submit(Token(token).transfer(bob, 4n));
          const look = clock.provide(statusOf(behind));
          if (isFarBehind) last = before;
          else yield* node.request("anvil_rollback", [1]);
          const looks = [yield* look, yield* look];
          yield* clock.skip(2 * TWO_MINUTES);
          looks.push(yield* look, yield* look);
          assert.deepStrictEqual(looks, Array(4).fill("Pending"));
          last = undefined;
          if (!isFarBehind) {
            // a bundler that has both keeps the second for the first. This one has to be given it again
            yield* again(1);
            yield* bundled;
            yield* again(2);
          }
          yield* bundled;
          assert.strictEqual(yield* look, "Included");
        }).pipe(Effect.provide(Mine()), provide, stopped);
        assert.strictEqual(yield* Token(token).balanceOf(bob), 5n);
      }).pipe(Effect.provide(Manual)),
    );
  }

  it.effect("and not before: it runs when a reorg takes that account away", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const node = yield* Transport.Transport;
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(giving(token, yield* funded));
        yield* deployed();
        yield* Chain.mine(8);
        assert.strictEqual(yield* statusOf(pending), "Pending");
        yield* node.request("anvil_rollback", [9]);
        yield* bundled;
        assert.strictEqual(yield* statusOf(pending), "Included");
      }).pipe(Effect.provide(Mine()));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
    }).pipe(Effect.provide(Manual)),
  );

  for (const [does, isHonest] of [
    ["one refuses a block it does not have", true],
    ["one answers of another block", false],
  ] as const) {
    const title = `and not when it is the one that deployed it, on a node whose machines differ: ${does}`;
    it.effect(title, () =>
      Effect.gen(function* () {
        const { token } = yield* setup;
        const node = yield* Transport.Transport;
        const before = yield* node.request("eth_blockNumber", []);
        let behind = false;
        // the machine that says the code is up to date, the one that answers calls is behind
        const skewed = betweenNode((request) => (method, params) => {
          if (!behind) return request(method, params);
          if (method === "eth_getLogs" && isHonest) return Effect.succeed([]);
          if (method !== "eth_call") return request(method, params);
          const [call, block] = params as readonly [unknown, string];
          return isHonest && block !== "latest"
            ? answered(-32000, "header not found")
            : request(method, [call, before]);
        });
        const forgetting = between(
          (request) => (method, params) =>
            method === "eth_getUserOperationReceipt" && behind
              ? Effect.succeed(null)
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit(giving(token, yield* funded));
          yield* arrived(token);
          behind = true;
          const said = yield* Effect.result(statusOf(pending));
          const status = said._tag === "Success" && said.success;
          if (isHonest) assert.notStrictEqual(status, "Dropped");
          // the logs say that it is this one
          else assert.strictEqual(status, "Included");
          behind = false;
          assert.strictEqual(yield* statusOf(pending), "Included");
        }).pipe(Effect.provide(Mine()), skewed, forgetting);
      }).pipe(Effect.provide(TestBundler.layer())),
    );
  }
});

anvil("The node says what became of an operation", (it) => {
  it.effect("when the bundler names a transaction that has nothing of it, or that is nowhere", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      for (const named of ["another", "nowhere"] as const) {
        let other: unknown;
        const lying = between(
          (request) => (method, params) =>
            method === "eth_getUserOperationReceipt" && other !== undefined
              ? Effect.map(request(method, params), (said) => ({
                  ...(said as object),
                  receipt: other,
                }))
              : request(method, params),
        );
        yield* Effect.gen(function* () {
          const node = yield* Transport.Transport;
          const me = yield* funded;
          const [first] = yield* Tx.send(giving(token, me, 0n));
          const receipt = yield* node.request("eth_getTransactionReceipt", [
            first!.transactionHash,
          ]);
          const pending = yield* Tx.submit(Token(token).transfer(bob, 1n));
          yield* arrived(token, named === "another" ? 1n : 2n);
          other =
            named === "another"
              ? receipt
              : { ...(receipt as object), transactionHash: Hash.keccak256Utf8("nowhere") };
          assert.strictEqual(yield* statusOf(pending), "Included");
          assert.strictEqual((yield* Tx.wait(pending))[0]!.logs.length, 2);
        }).pipe(Effect.provide(Mine()), lying);
      }
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("when the bundler is gone", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      let gone = false;
      const leaving = between(
        (request) => (method, params) => (gone ? silence : request(method, params)),
      );
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pending = yield* Tx.submit(giving(token, me));
        gone = true;
        // the node has nothing of it yet, and the bundler cannot say
        assert.strictEqual((yield* Effect.flip(statusOf(pending)))._tag, "SignerError");
        gone = false;
        yield* bundled;
        gone = true;
        assert.strictEqual(yield* statusOf(pending), "Included");
      }).pipe(Effect.provide(Mine()), leaving);
    }).pipe(Effect.provide(Manual)),
  );
});
