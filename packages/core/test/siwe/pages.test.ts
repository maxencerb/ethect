/** The files that the reference of `Siwe` gives to copy, run as its pages have them. */
import { assert, describe, it } from "@effect/vitest";
import { type Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Redis } from "effect/persistence/Redis";
import { mainnet } from "../../src/chains.ts";
import { SignOnly, Transport } from "../../src/index.ts";
import { Siwe } from "../../src/siwe.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { programs } from "../harness/page.ts";
import { alice, keyOf } from "../signer/local/kit.ts";

const Alice = SignOnly.privateKey(keyOf(alice));
const fields = { domain: "app.example.com", uri: "https://app.example.com" };

describe("reference/siwe", () => {
  it.effect("nonces-in-redis.ts gives a nonce once, to whichever server asks", () =>
    Effect.gen(function* () {
      const { NoncesInRedis } = yield* programs<{
        readonly NoncesInRedis: Layer.Layer<Siwe.Nonces, never, Redis>;
      }>("reference/siwe/nonces", ["nonces-in-redis.ts"]);
      const kept = new Map<string, string>();
      const sent: Array<ReadonlyArray<string>> = [];
      const answers: Record<string, (key: string, value?: string) => unknown> = {
        SET: (key, value) => (kept.set(key, value!), "OK"),
        GETDEL: (key) => {
          const value = kept.get(key) ?? null;
          kept.delete(key);
          return value;
        },
      };
      const FakeRedis = Layer.succeed(Redis)({
        send: (command: string, ...args: ReadonlyArray<string>) =>
          Effect.sync(() => {
            sent.push([command, ...args]);
            return answers[command]!(args[0]!, args[1]);
          }),
      } as unknown as Context.Service.Shape<typeof Redis>);
      const server = Effect.map(
        Layer.build(Layer.fresh(Layer.provide(NoncesInRedis, FakeRedis))),
        (nonces) => Effect.provide(nonces),
      );
      const [one, two] = [yield* server, yield* server];

      const nonce = yield* one(Siwe.nonce);
      assert.deepStrictEqual(sent, [["SET", `nonce:${nonce}`, "1", "EX", "600"]]);
      const signed = yield* Siwe.signIn({ ...fields, chainId: 1, nonce }).pipe(
        Effect.provide(Alice),
      );
      const verify = Siwe.verify(signed, { domain: fields.domain }).pipe(
        Effect.provideService(Transport.Transport, FakeNode.make({ chainId: 1 }).transport),
      );
      assert.strictEqual((yield* two(verify)).address, alice.address);
      const again = yield* Effect.flip(one(verify));
      assert.strictEqual(again._tag === "SiweRefused" && again.reason._tag, "Nonce");
    }),
  );

  it.effect("verify.ts refuses a message for a chain that the server does not read", () =>
    Effect.gen(function* () {
      const { verify } = yield* programs<{
        readonly verify: (
          signed: Siwe.Signed,
          domain: string,
        ) => Effect.Effect<Siwe.Message, Siwe.Malformed, Siwe.Nonces | Transport.Chains>;
      }>("reference/siwe/verify", ["verify.ts"]);
      yield* Effect.gen(function* () {
        const signedFor = (chainId: number) =>
          Effect.flatMap(Siwe.nonce, (nonce) => Siwe.signIn({ ...fields, chainId, nonce })).pipe(
            Effect.provide(Alice),
          );
        const message = yield* verify(yield* signedFor(1), fields.domain);
        assert.strictEqual(message.address, alice.address);
        const refused = yield* Effect.flip(verify(yield* signedFor(5), fields.domain));
        assert.strictEqual(refused._tag, "SiweMalformed");
        assert.strictEqual(refused.field, "chainId");
        assert.include(refused.message, "chain 5");
      }).pipe(
        Effect.provide(
          Layer.merge(
            Siwe.Nonces.memory(),
            Transport.chains([mainnet.pipe(Transport.http("http://127.0.0.1:1"))]),
          ),
        ),
        Effect.provide(FetchHttpClient.layer),
      );
    }),
  );
});
