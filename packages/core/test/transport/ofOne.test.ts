import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Predicate, Result } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, TransportError } from "../../src/index.ts";
import { OfOne } from "../../src/transport/ofOne.ts";
import { chain } from "../harness/chains.ts";

const http = (status: number) =>
  new TransportError.TransportError({
    reason: { _tag: "HttpStatus", status, body: "" },
    message: `HTTP ${status}`,
  });
const [busy, broken, closed] = [http(429), http(502), http(403)];
const without = RpcError.fromWire({ code: -32601, message: "Method not found" });
const misread = RpcError.fromWire({ code: -32602, message: "invalid params" });

/** What a member says of an operation: it has it, it does not, or why it cannot say. */
type Said = string | null | Transport.Error;

const method = "eth_getUserOperationByHash";
/** The members that were asked for each method, in order. */
const members = (answers: ReadonlyArray<Effect.Effect<Said>>) => {
  const asked: Array<string> = [];
  const connectors = answers.map((answer, index) =>
    Transport.fromLayer(
      Layer.succeed(Transport.Transport)({
        request: (name) => {
          if (name === "eth_chainId") return Effect.succeed("0x1");
          asked.push(`${name} ${index}`);
          return Effect.flatMap(answer, (said) =>
            Predicate.isNotNull(said) && !Predicate.isString(said)
              ? Effect.fail(said)
              : Effect.succeed(said),
          );
        },
      }),
    ),
  );
  const [first, ...others] = connectors;
  return { asked, list: [first!, ...others] as const };
};

const evenly: typeof Transport.fallback = ([first, ...others], options) =>
  Transport.weighted([[first!, 1], ...others.map((member) => [member, 1] as const)], options);

/** What is answered over a list, as its members say these. */
const told = (connector: Transport.Connector, name = method) =>
  Effect.gen(function* () {
    const { request } = yield* Transport.Transport;
    const said = yield* Effect.result(request(name, ["0x01"]));
    return Result.isSuccess(said) ? said.success : said.failure;
  }).pipe(
    Effect.provide(Transport.layer(chain(1).pipe(connector))),
    // a pause before the same question would wait for the clock of the test
    Effect.provideService(Transport.Retries, { while: () => false }),
  );

/** The question is for the one member that has it. */
const ofOne = Effect.provideService(OfOne, { method, isThere: Predicate.isNotNull });

describe("a question that one member alone can answer", () => {
  for (const [name, answers, expected] of [
    ["the second one has it", [null, "it"], "it"],
    ["the second one has it, and the first gave no answer", [busy, "it"], "it"],
    ["the first one has it", ["it", busy], "it"],
    ["one gave no answer: it may be the one", [null, busy], busy],
    ["the same, the other way round", [busy, null], busy],
    ["two gave no answer: the first", [null, busy, broken], busy],
    ["none has it", [null, null], null],
    ["one has it not, and the other does not take the question", [null, without], null],
    ["the same, the other way round", [without, null], null],
    ["one is not let in: it may be the one", [null, http(401)], http(401)],
    ["one is no longer paid for", [null, http(402)], http(402)],
    ["one refuses everybody", [closed, null], closed],
    ["one does not read the question", [null, misread], misread],
    ["one has nothing at its address", [http(404), null], null],
    ["nobody takes the question", [without, http(501)], without],
  ] as const) {
    it.effect(`${name}`, () =>
      Effect.gen(function* () {
        for (const merge of [Transport.fallback, evenly]) {
          const { list } = members(answers.map((answer) => Effect.succeed(answer)));
          assert.deepStrictEqual(yield* told(merge(list)).pipe(ofOne), expected);
        }
      }),
    );
  }

  it.effect("one that never answers does not hold up the one that has it", () =>
    Effect.gen(function* () {
      const { list } = members([Effect.never, Effect.succeed("it")]);
      assert.strictEqual(yield* told(Transport.fallback(list)).pipe(ofOne), "it");
    }),
  );

  it.effect("one that never answers is waited for three seconds: it may be the one", () =>
    Effect.gen(function* () {
      const { list } = members([Effect.succeed(null), Effect.never]);
      const asked = yield* Effect.forkChild(told(Transport.fallback(list)).pipe(ofOne));
      yield* TestClock.adjust("2900 millis");
      assert.isUndefined(asked.pollUnsafe());
      yield* TestClock.adjust("100 millis");
      const said = yield* Fiber.join(asked);
      assert(said instanceof TransportError.TransportError);
      assert.deepStrictEqual(
        [said.reason._tag, said.message],
        ["Timeout", `custom did not answer ${method} within 3s`],
      );
    }),
  );

  it.effect("of a list in a list, each member is asked too", () =>
    Effect.gen(function* () {
      const [none, it, silent] = [null, "it", busy].map(
        (answer) => members([Effect.succeed(answer)]).list[0],
      );
      const inner = (first: typeof none, second: typeof none) =>
        Transport.fallback([none!, Transport.fallback([first!, second!])]);
      assert.strictEqual(yield* told(inner(none, it)).pipe(ofOne), "it");
      assert.strictEqual(yield* told(inner(none, silent)).pipe(ofOne), busy);
      assert.strictEqual(yield* told(inner(none, none)).pipe(ofOne), null);
    }),
  );

  it.effect("any other question goes to one member, as before", () =>
    Effect.gen(function* () {
      const { asked, list } = members([Effect.succeed(null), Effect.succeed("it")]);
      const over = Transport.fallback(list);
      assert.strictEqual(yield* told(over), null);
      assert.strictEqual(yield* told(over, "eth_getUserOperationReceipt").pipe(ofOne), null);
      assert.deepStrictEqual(asked, [`${method} 0`, "eth_getUserOperationReceipt 0"]);
    }),
  );
});
