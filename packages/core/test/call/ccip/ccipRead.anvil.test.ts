import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { createPublicClient, http } from "viem";
import { type Address, Call, type Hex, type TransportError } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { AnvilNode } from "../../../src/testing.ts";
import * as Compiled from "../../fixtures/contracts/Prices.ts";
import { oneAnvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { get, GOLD, honest, json, prices, serve, signed, SILVER } from "./gateway.ts";

// Prices kept on a server, read through real HTTP: a contract that asks and checks, a gateway on
// this machine, and `fetch`. Each test has a contract of its own on the one node. What needs
// neither is in `ccipRead.test.ts`.

/** `Call.ccipRead` over the reader in context, for the hosts named, with the client `fetch` is. */
const reads = (hosts: ReadonlyArray<string>) =>
  Call.ccipRead({ hosts }).pipe(Layer.provide(FetchHttpClient.layer));

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error as TransportError.TransportError);

oneAnvil("Call.ccipRead, over HTTP", (it) => {
  it.effect("a contract that keeps its data on a server is read as any other", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { address, contract } = yield* prices(get(gateway.url));
      const read = contract.priceOf(GOLD);
      assert.strictEqual(yield* read.pipe(Effect.provide(reads([gateway.host]))), 1_000n);
      const [asked] = gateway.requests;
      assert.strictEqual(gateway.requests.length, 1);
      assert.strictEqual(asked!.method, "GET");
      assert.strictEqual(asked!.url, `/${address}/${GOLD}`);
      // nothing of the program: no trace
      assert.notProperty(asked!.headers, "traceparent");
      assert.notProperty(asked!.headers, "b3");

      const { httpUrl } = yield* AnvilNode.AnvilNode;
      const viem = createPublicClient({ transport: http(httpUrl) });
      const theirs = yield* Effect.promise(() =>
        viem.readContract({
          address,
          abi: Compiled.abi,
          functionName: "priceOf",
          args: [GOLD],
        }),
      );
      assert.strictEqual(theirs, 1_000n);
      assert.deepStrictEqual(
        gateway.requests.map(({ url }) => url),
        [asked!.url, asked!.url],
      );
    }),
  );

  it.effect("without it the read fails with the lookup, and no server is asked", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get(gateway.url));
      const error = yield* Effect.flip(contract.priceOf(GOLD));
      assert.strictEqual(error._tag, "RevertUnknown");
      assert.strictEqual((error as { selector: string }).selector, "0x556f1830");
      assert.strictEqual(gateway.requests.length, 0);
    }),
  );

  it.effect("the reads of one wave share an eth_call, and so do their calls back", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { address, contract } = yield* prices(get(gateway.url));
      const counting = Counting.make();
      const read = yield* Call.all([
        contract.priceOf(GOLD),
        contract.signer(),
        contract.priceOf(SILVER),
      ]).pipe(Effect.provide(reads([gateway.host])), counting.provide);
      assert.deepStrictEqual([read[0], read[2]], [1_000n, 10n]);
      assert.strictEqual(gateway.requests.length, 2);
      // the three calls leave together: what is sent to the contract itself is a call back
      const direct = counting.requests.filter(({ params }) => {
        const [{ to }] = params as [{ to?: string }];
        return to?.toLowerCase() === address;
      });
      assert.isAtMost(direct.length, 2);
      assert.isAtMost(counting.requests.length, 4);
    }),
  );

  it.effect("said from an account, both calls are made as that account", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get(gateway.url));
      const [, alice] = yield* Eth.accounts();
      const mine = contract.priceForMe(GOLD).pipe(Call.from(alice!));
      assert.strictEqual(yield* mine.pipe(Effect.provide(reads([gateway.host]))), 1_000n);
    }),
  );

  it.effect("a price of another request is refused by the contract, with its own error", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(async ({ url }, response) => {
        const [, contract] = url.split("/") as [string, Address.Address];
        json(response, { data: await signed(contract, SILVER, 10n) });
      });
      const { contract } = yield* prices(get(gateway.url));
      const error = yield* contract
        .priceOf(GOLD)
        .pipe(Effect.provide(reads([gateway.host])), Effect.flip);
      assert.strictEqual(error._tag, "NotSigned");
      assert.strictEqual((error as { readonly id: Hex.Hex }).id, GOLD);
    }),
  );

  it.effect("an answer of a wrong length reaches the contract, which reverts", () =>
    Effect.gen(function* () {
      const gateway = yield* serve((_, response) => json(response, { data: "0x1234" }));
      const { contract } = yield* prices(get(gateway.url));
      const error = yield* contract
        .priceOf(GOLD)
        .pipe(Effect.provide(reads([gateway.host])), Effect.flip);
      assert.strictEqual(error._tag, "RevertUnknown");
    }),
  );

  it.effect("a redirect is not followed: the server it leads to is not asked", () =>
    Effect.gen(function* () {
      const elsewhere = yield* serve(honest);
      const gateway = yield* serve(
        ({ url }, response) =>
          void response.writeHead(302, { location: `${elsewhere.url}${url}` }).end(),
      );
      const { contract } = yield* prices(get(gateway.url));
      const error = yield* failure(
        contract.priceOf(GOLD).pipe(Effect.provide(reads([gateway.host]))),
      );
      assert.strictEqual(
        error.message,
        `The gateway ${get(gateway.url)} gave no answer: it redirects to ${elsewhere.host}, and is not followed`,
      );
      assert.strictEqual(gateway.requests.length, 1);
      assert.strictEqual(elsewhere.requests.length, 0);
    }),
  );
});
