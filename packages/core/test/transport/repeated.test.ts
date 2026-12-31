/**
 * What a `CodecError` keeps of an answer: all of it as it came, and nothing of what the node was asked
 * with. The general test, `secrets.test.ts`, looks at everything that a program writes of it.
 */
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Redacted } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { anvil } from "../../src/chains.ts";
import {
  type Address,
  type Call,
  type Chain,
  type CodecError,
  Eip1193,
  Erc20,
  Transport,
} from "../../src/index.ts";
import { Debug, Eth } from "../../src/rpc.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

const key = "a-key-of-a-provider";
const http = Transport.http(Redacted.make(`https://node.test/v2/${key}`));

const chainId = Effect.flip(Eth.chainId());

const answered = (result: unknown) =>
  chainId.pipe(
    Effect.provide(alone(http)),
    Effect.provide(
      MockHttp.make((body) => Effect.succeed(MockHttp.json(MockHttp.result(body, result)))).layer,
    ),
  );

/** `inside`, in as many lists as `depth`, each in the next. */
const nested = (depth: number, inside: unknown): unknown =>
  Array.from({ length: depth }).reduce<unknown>((under) => [under], inside);

/** Whether a text is in an answer, however deep: `JSON.stringify` has no stack for some. */
const holds = (answer: unknown, text: string): boolean => {
  const left = [answer];
  while (left.length > 0) {
    const one = left.pop();
    if (typeof one === "string" && one.includes(text)) return true;
    if (typeof one === "object" && one !== null) left.push(...Object.values(one));
  }
  return false;
};

describe("an answer that a method cannot read", () => {
  it.effect.each([{ code: 7, by: ["a node", null, true] }, "0xzz", null, [1.5]])(
    "is kept as it came: %j",
    (result) =>
      Effect.gen(function* () {
        const error = yield* answered(result);
        assert.strictEqual(error._tag, "CodecError");
        if (error._tag === "CodecError") assert.deepStrictEqual(error.value, result);
      }),
  );

  it.effect("is kept without the key of the node, and the rest of it as it came", () =>
    Effect.gen(function* () {
      const error = yield* answered({ code: 7, at: `/v2/${key}`, [key]: ["a node", null] });
      if (error._tag !== "CodecError") return assert.fail(String(error));
      assert.deepStrictEqual(error.value, {
        code: 7,
        at: "<redacted>",
        "<redacted>": ["a node", null],
      });
      assert.strictEqual(error.cause.name, "SchemaError");
    }),
  );

  it.effect("is kept without the key, however deep it is", () =>
    Effect.gen(function* () {
      const error = yield* answered(nested(300, `/v2/${key}`));
      if (error._tag !== "CodecError") return assert.fail(String(error));
      assert.isFalse(holds(error.value, key));
      // one that repeats nothing is whole at any depth
      const deep = nested(300, "nothing of it");
      const whole = yield* answered(deep);
      if (whole._tag !== "CodecError") return assert.fail(String(whole));
      assert.deepStrictEqual(whole.value, deep);
    }),
  );

  it.effect("is kept without the key when it nests deeper than can be read", () =>
    Effect.gen(function* () {
      // as text: `JSON.stringify` has no stack for it either
      const call = `{"type":"CALL","from":"0x${"11".repeat(20)}","gas":"0x1","gasUsed":"0x1","input":"0x","calls":[`;
      const depth = 5000;
      const trace = `${call.repeat(depth)}"/v2/${key}"${"]}".repeat(depth)}`;
      const error = yield* Debug.traceTransaction(`0x${"ab".repeat(32)}`, {
        tracer: "callTracer",
      }).pipe(
        Effect.provide(alone(http)),
        Effect.provide(
          MockHttp.make(({ id }) =>
            Effect.succeed(new Response(`{"jsonrpc":"2.0","id":${id},"result":${trace}}`)),
          ).layer,
        ),
        Effect.flip,
      );
      if (error._tag !== "CodecError") return assert.fail(String(error));
      assert.include(error.message, "It nests deeper than can be read");
      assert.isFalse(holds(error.value, key));
    }),
  );

  const batching = Transport.http("https://batch.test", { batch: {} });
  const transports = {
    "a node": http,
    "a node that is sent batches": batching,
    "a node of several": Transport.fallback([http, batching]),
    "a node that a middleware asks twice, for the first answer": (chain: Chain.Chain) =>
      chain.pipe(
        http,
        Transport.wrap({
          request: (request, next) => Effect.raceFirst(next(request), next(request)),
        }),
      ),
  };
  type Question = Effect.Effect<
    bigint,
    Call.Error | CodecError.CodecError,
    Call.Reader | Transport.Transport
  >;
  const questions: Readonly<Record<string, Question>> = {
    "a method": Eth.blockNumber(),
    "a read of a contract": Erc20(`0x${"70".repeat(20)}` as Address.Address).totalSupply(),
  };
  const each = (Object.keys(transports) as Array<keyof typeof transports>).flatMap((of) =>
    Object.keys(questions).map((asked) => [asked, of] as const),
  );
  it.effect.each(each)(
    "is kept without the token that its request was given, when another one left since: %s, %s",
    ([asked, of]) =>
      Effect.gen(function* () {
        const secondIsOut = yield* Deferred.make<void>();
        const tokens: Array<string> = [];
        // it repeats the token of the first one, once it has the second one too
        const node = MockFetch.make(({ body, headers }) =>
          Effect.gen(function* () {
            const sent = JSON.parse(body);
            const [{ method }] = [sent].flat();
            const token = headers["authorization"]!;
            const answering = (result: unknown) =>
              MockHttp.json(
                Array.isArray(sent)
                  ? sent.map((call) => MockHttp.result(call, result))
                  : MockHttp.result(sent, result),
              );
            if (method === "eth_chainId") return answering("0x7a69");
            if (tokens.push(token) === 2) {
              yield* Deferred.succeed(secondIsOut, undefined);
              return yield* Effect.never;
            }
            yield* Deferred.await(secondIsOut);
            return answering(`${token} is not known`);
          }),
        );
        // a client whose token is another one each time
        let made = 0;
        const client = Layer.effect(HttpClient.HttpClient)(
          Effect.map(
            HttpClient.HttpClient,
            HttpClient.mapRequest((request) =>
              HttpClientRequest.setHeader(request, "authorization", `Bearer ${marker}-${made++}`),
            ),
          ),
        ).pipe(Layer.provide(node));
        const seen = yield* Effect.gen(function* () {
          const first = yield* Effect.forkChild(observed(questions[asked]!));
          while (tokens.length === 0) yield* Effect.yieldNow;
          yield* Effect.forkChild(Effect.exit(Eth.gasPrice()));
          return yield* Fiber.join(first);
        }).pipe(Effect.provide(Transport.layer(transports[of](anvil))), Effect.provide(client));
        assert.isAtLeast(new Set(tokens).size, 2);
        assertSealed(seen);
        const { error } = seen;
        const codec = error._tag === "CodecError" ? error : error.cause;
        assert.include(codec, {
          _tag: "CodecError",
          value: "<redacted:authorization> is not known",
        });
      }),
  );

  it.effect("is the very object that a wallet gave, one that throws while it is read too", () =>
    Effect.gen(function* () {
      const result = {
        get at(): string {
          throw new Error("this one cannot be read");
        },
      };
      const provider = {
        request: () => Promise.resolve(result),
        on: () => {},
        removeListener: () => {},
      };
      const wallet = Transport.eip1193(provider);
      for (const transport of [wallet, Transport.fallback([wallet, http])]) {
        const error = yield* chainId.pipe(
          Effect.provide(
            alone(transport).pipe(Layer.provide(MockHttp.make(() => Effect.never).layer)),
          ),
        );
        const codec = error._tag === "CodecError" ? error : error.cause;
        assert.strictEqual((codec as { readonly value?: unknown }).value, result);
      }
      const bare = yield* chainId.pipe(Effect.provide(Eip1193.layer(provider)));
      if (bare._tag !== "CodecError") return assert.fail(String(bare));
      assert.strictEqual(bare.value, result);
    }),
  );
});
