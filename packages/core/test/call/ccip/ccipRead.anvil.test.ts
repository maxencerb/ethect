import { assert } from "@effect/vitest";
import { Effect, Layer, Result } from "effect";
import { FetchHttpClient } from "effect/http";
import { createPublicClient, http } from "viem";
import {
  Abi,
  Address,
  Call,
  Fn,
  type Hex,
  Revert,
  type TransportError,
  Tx,
} from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { AnvilNode, TestSigner } from "../../../src/testing.ts";
import * as Offchain from "../../fixtures/contracts/OffchainResolver.ts";
import * as Compiled from "../../fixtures/contracts/Prices.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import * as FakeHttp from "../../ens/fakeHttp.ts";
import { get, GOLD, honest, json, prices, Prices, serve, signed, SILVER } from "./gateway.ts";

// Prices kept on a server, read through real HTTP: a contract that asks and checks, a gateway on
// this machine, and `fetch`.

/** `Call.ccipRead` over the reader in context, for the hosts named, with the client `fetch` is. */
const reads = (hosts: ReadonlyArray<string>) =>
  Call.ccipRead({ hosts }).pipe(Layer.provide(FetchHttpClient.layer));

/** The reader in context with a `callMany`, which writes down how many calls it was given. */
const many = (sizes: Array<number> = []) =>
  Layer.unwrap(
    Effect.map(Call.Reader, (inner) =>
      Call.reader({
        call: inner.call,
        callMany: (requests) => {
          sizes.push(requests.length);
          return Effect.forEach(requests, (request) =>
            inner.call(request).pipe(
              Effect.map((data) => Result.succeed(data)),
              Effect.catchTag("RevertUnknown", (revert) => Effect.succeed(Result.fail(revert))),
            ),
          );
        },
      }),
    ),
  );

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) => error as TransportError.TransportError);

anvil("Call.ccipRead", (it) => {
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

  it.effect("a reader that takes several calls at once keeps doing so", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get(gateway.url));
      const nothing = yield* deploy(Compiled);
      const sizes: Array<number> = [];
      const outcomes = yield* Call.all(
        [
          contract.priceOf(GOLD),
          contract.signer(),
          contract.priceOf(SILVER),
          Call.raw({ to: nothing, data: "0x12345678" }),
        ],
        { mode: "result" },
      ).pipe(Effect.provide(reads([gateway.host]).pipe(Layer.provide(many(sizes)))));
      assert.deepStrictEqual(sizes, [4]);
      assert.deepStrictEqual(
        outcomes.map((outcome) => outcome._tag),
        ["Success", "Success", "Success", "Failure"],
      );
      assert.deepStrictEqual(Result.getOrThrow(outcomes[0]), 1_000n);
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

  it.effect("a function that keeps its answer asks the server once", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get(gateway.url));
      const Rules = Call.caching({
        functions: [Call.rule(Prices.priceOf, { timeToLive: "1 minute" })],
      });
      const twice = Effect.gen(function* () {
        return [yield* contract.priceOf(GOLD), yield* contract.priceOf(GOLD)];
      });
      const read = yield* twice.pipe(Effect.provide([reads([gateway.host]), Rules]));
      assert.deepStrictEqual(read, [1_000n, 1_000n]);
      assert.strictEqual(gateway.requests.length, 1);
    }),
  );
});

anvil("the hosts Call.ccipRead asks", (it) => {
  const Asked = (http: FakeHttp.FakeHttp, options?: Call.CcipRead) =>
    Call.ccipRead(options).pipe(Layer.provide(http.layer));

  it.effect("one that is not named is passed over, and the next is asked", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get("https://elsewhere.test"), get(gateway.url));
      const read = contract.priceOf(GOLD);
      assert.strictEqual(yield* read.pipe(Effect.provide(reads([gateway.host]))), 1_000n);
      const none = yield* failure(read.pipe(Effect.provide(Asked(FakeHttp.none, { hosts: [] }))));
      assert.strictEqual(none._tag, "TransportError");
      assert.deepStrictEqual(none.reason, { _tag: "Unreachable" });
    }),
  );

  it.effect("a host is compared whole, after the contract's values are in the URL", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x" }));
      const allowed = { hosts: ["Prices.Example.com"] };
      const asks = (url: string) =>
        Effect.gen(function* () {
          const { contract } = yield* prices(url);
          const before = http.requests.length;
          yield* Effect.exit(contract.priceOf(GOLD).pipe(Effect.provide(Asked(http, allowed))));
          return http.requests.length > before;
        });
      assert.isTrue(yield* asks("https://prices.example.com/{data}"));
      assert.isTrue(yield* asks("https://prices.example.com:443/{data}"));
      for (const url of [
        "https://prices.example.com.evil.test/{data}",
        "https://prices.example.com@evil.test/{data}",
        "https://evil.test/prices.example.com/{data}",
        "https://prices.example.com:8443/{data}",
        "https://sub.prices.example.com/{data}",
        "https://{data}.evil.test/",
        "http://prices.example.com/{data}",
        "file://prices.example.com/{data}",
        "prices.example.com/{data}",
      ]) {
        assert.isFalse(yield* asks(url), url);
      }
    }),
  );

  it.effect("with none named, a server has a domain name: no address, and no name alone", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x" }));
      const { contract } = yield* prices("https://prices.example.com./{data}");
      yield* Effect.exit(contract.priceOf(GOLD).pipe(Effect.provide(Asked(http))));
      assert.strictEqual(http.requests.length, 1);
      const hosts = [
        "localhost:8443",
        "localhost.",
        "kubernetes",
        "127.0.0.1",
        "127.0.0.1.",
        "0x7f.1",
        "2130706433",
        "10.0.0.1",
        "169.254.169.254",
        "93.184.216.34",
        "[::1]:2376",
        "[::ffff:127.0.0.1]",
        "[2606:4700::1111]",
      ];
      for (const host of hosts) {
        const url = `https://${host}/{data}`;
        const { contract: hostile } = yield* prices(url);
        const read = hostile.priceOf(GOLD);
        const error = yield* failure(read.pipe(Effect.provide(Asked(FakeHttp.none))));
        assert.strictEqual(
          error.message,
          `The gateway ${url} gave no answer: ${new URL(url).host} is not a domain name, and is asked only when the program names it in its hosts`,
        );
      }
      // named, it is asked
      const { contract: mine } = yield* prices("https://10.0.0.1:8443/{data}");
      const named = Asked(http, { hosts: ["10.0.0.1:8443"] });
      yield* Effect.exit(mine.priceOf(GOLD).pipe(Effect.provide(named)));
      assert.strictEqual(http.requests.length, 2);
    }),
  );

  it.effect("this machine is asked only once the program names it", () =>
    Effect.gen(function* () {
      const gateway = yield* serve(honest);
      const { contract } = yield* prices(get(gateway.url));
      const any = Call.ccipRead().pipe(Layer.provide(FetchHttpClient.layer));
      const error = yield* failure(contract.priceOf(GOLD).pipe(Effect.provide(any)));
      assert.strictEqual(
        error.message,
        `The gateway ${get(gateway.url)} gave no answer: it is not an https URL`,
      );
      assert.strictEqual(gateway.requests.length, 0);
    }),
  );
});

anvil("a gateway that is hostile", (it) => {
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

  it.effect("half a byte is no answer", () =>
    Effect.gen(function* () {
      const gateway = yield* serve((_, response) => json(response, { data: "0x123" }));
      const { contract } = yield* prices(get(gateway.url));
      const error = yield* failure(
        contract.priceOf(GOLD).pipe(Effect.provide(reads([gateway.host]))),
      );
      assert.strictEqual(error.message, `The gateway ${get(gateway.url)} answered what is not hex`);
      assert.deepStrictEqual(error.reason, { _tag: "MalformedResponse", body: '{"data":"0x123"}' });
    }),
  );

  it.effect(
    "an answer that never ends is dropped at ten seconds, or at 10 MiB",
    () =>
      Effect.gen(function* () {
        const drips = yield* serve((_, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          const timer = setInterval(() => response.write("a"), 50);
          response.on("close", () => clearInterval(timer));
        });
        const floods = yield* serve((_, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          const chunk = "a".repeat(1024 * 1024);
          const more = () => {
            while (!response.destroyed && response.write(chunk));
          };
          response.on("drain", more);
          more();
        });
        const { contract: slow } = yield* prices(get(drips.url));
        const { contract: large } = yield* prices(get(floods.url));
        const Reads = reads([drips.host, floods.host]);
        const [late, many] = yield* Effect.all(
          [failure(slow.priceOf(GOLD)), failure(large.priceOf(GOLD))],
          { concurrency: "unbounded" },
        ).pipe(Effect.provide(Reads));
        assert.strictEqual(
          late.message,
          `The gateway ${get(drips.url)} gave no answer: it did not answer within 10 seconds`,
        );
        assert.strictEqual(
          many.message,
          `The gateway ${get(floods.url)} gave no answer: the lookup has read its 10 MiB of answers`,
        );
      }),
    20_000,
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
        `The gateway ${get(gateway.url)} gave no answer: it cannot be reached, or it answered with a redirect`,
      );
      assert.strictEqual(gateway.requests.length, 1);
      assert.strictEqual(elsewhere.requests.length, 0);
    }),
  );

  it.effect("a 4xx stops the lookup, a 5xx goes on, and both say their status", () =>
    Effect.gen(function* () {
      const no = yield* serve((_, response) => json(response, { message: "no such price" }, 404));
      const down = yield* serve((_, response) => json(response, {}, 503));
      const good = yield* serve(honest);
      const Reads = reads([no.host, down.host, good.host]);
      const { contract: over } = yield* prices(get(down.url), get(good.url));
      assert.strictEqual(yield* over.priceOf(GOLD).pipe(Effect.provide(Reads)), 1_000n);
      const { contract: stopped } = yield* prices(get(no.url), get(good.url));
      const error = yield* failure(stopped.priceOf(GOLD).pipe(Effect.provide(Reads)));
      assert.strictEqual(
        error.message,
        `The gateway ${get(no.url)} answered with HTTP status 404: no such price`,
      );
      assert.deepStrictEqual(error.reason, {
        _tag: "HttpStatus",
        status: 404,
        body: '{"message":"no such price"}',
      });
      assert.strictEqual(good.requests.length, 1);
    }),
  );
});

anvil("a contract that asks for what it may not", (it) => {
  const configure = Fn.nonpayable()("configure", {
    inputs: [Abi.array(Abi.string), Abi.uint256, Abi.address, Abi.bool],
  });
  const resolve = Fn.view()("resolveWithGateways", {
    inputs: [Abi.bytes, Abi.bytes, Abi.array(Abi.string)],
    outputs: { result: Abi.bytes, resolver: Abi.address },
  });
  const urls = ["https://gateway.test/{data}"];
  const Reads = (http: FakeHttp.FakeHttp) => Call.ccipRead().pipe(Layer.provide(http.layer));
  const setup = (hops: bigint, sender: Address.Address) =>
    Effect.gen(function* () {
      const to = yield* deploy(Offchain);
      yield* Tx.send({ to, data: configure(urls, hops, sender, false) });
      return { to, read: resolve("0x", "0x1234", []).at(to) };
    }).pipe(Effect.provide(TestSigner.layer()));

  /** The revert of the contract, with why its lookup has no answer. */
  const revertOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.map(Effect.flip(effect), (error) => {
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.selector, "0x556f1830");
      return error;
    });

  it.effect("a lookup in the name of another contract is refused, and no server is asked", () =>
    Effect.gen(function* () {
      const other = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const { to, read } = yield* setup(1n, other);
      const error = yield* revertOf(read.pipe(Effect.provide(Reads(FakeHttp.none))));
      const why = `${to} asked for an offchain lookup in the name of ${other}`;
      assert.strictEqual(error.cause?.message, why);
      assert.isTrue(error.message.endsWith(`. ${why}`));
      // as without the layer, but for the reason
      const without = yield* Effect.flip(read);
      assert.strictEqual((without as Revert.Unknown).data, error.data);
      assert.strictEqual((without as Revert.Unknown).cause, undefined);
    }),
  );

  it.effect("a fifth lookup in a row is not followed", () =>
    Effect.gen(function* () {
      const { to, read } = yield* setup(5n, Address.zero);
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const error = yield* revertOf(read.pipe(Effect.provide(Reads(http))));
      assert.strictEqual(
        error.cause?.message,
        `${to} asked for more than 4 offchain lookups in a row`,
      );
      assert.strictEqual(http.requests.length, 4);
    }),
  );
});

anvil("a Call.all with a contract that is hostile", (it) => {
  const lie = Fn.nonpayable()("configure", {
    inputs: [Abi.array(Abi.string), Abi.uint256, Abi.address, Abi.bool],
  });
  const resolve = Fn.view()("resolveWithGateways", {
    inputs: [Abi.bytes, Abi.bytes, Abi.array(Abi.string)],
    outputs: { result: Abi.bytes, resolver: Abi.address },
  });
  const other = "0x00000000000000000000000000000000000000aa" as Address.Address;

  /** A price to read, a contract that lies about who asks, and one whose server is down. */
  const setup = Effect.gen(function* () {
    const gateway = yield* serve(honest);
    const down = yield* serve((_, response) => json(response, {}, 503));
    const { contract } = yield* prices(get(gateway.url));
    const { contract: unanswered } = yield* prices(get(down.url));
    const liar = yield* deploy(Offchain);
    yield* Tx.send({ to: liar, data: lie([get(gateway.url)], 1n, other, false) }).pipe(
      Effect.provide(TestSigner.layer()),
    );
    return {
      down,
      calls: [
        contract.signer(),
        resolve("0x", "0x1234", []).at(liar),
        unanswered.priceOf(GOLD),
        contract.priceOf(GOLD),
      ] as const,
      unanswered,
      liar,
      Reads: reads([gateway.host, down.host]),
      message: `The gateway ${get(down.url)} answered with HTTP status 503`,
    };
  });

  const readers = {
    "the reader that batches": undefined,
    "a reader with callMany": many(),
    "Call.direct": Call.direct,
  };

  it.effect.each(Object.entries(readers))("fails its own call, on %s", ([, below]) =>
    Effect.gen(function* () {
      const { calls, liar, Reads, message } = yield* setup;
      const Reader = below === undefined ? Reads : Reads.pipe(Layer.provide(below));
      const outcomes = yield* Call.all(calls, { mode: "result" }).pipe(Effect.provide(Reader));
      assert.deepStrictEqual(
        outcomes.map((outcome) => outcome._tag),
        ["Success", "Failure", "Failure", "Success"],
      );
      assert.deepStrictEqual(outcomes[3], Result.succeed(1_000n));
      const lied = Result.getOrThrow(Result.flip(outcomes[1]));
      const silent = Result.getOrThrow(Result.flip(outcomes[2]));
      assert.instanceOf(lied, Revert.Unknown);
      assert.strictEqual(
        lied.cause?.message,
        `${liar} asked for an offchain lookup in the name of ${other}`,
      );
      assert.instanceOf(silent, Revert.Unknown);
      assert.strictEqual(silent.selector, "0x556f1830");
      assert.strictEqual(silent.cause?._tag, "TransportError");
      assert.strictEqual(silent.cause?.message, message);
      assert.isTrue(silent.message.endsWith(`. ${message}`));

      // without the mode, the first of them is the failure of the whole
      const error = yield* Call.all(calls).pipe(Effect.provide(Reader), Effect.flip);
      assert.deepStrictEqual(error, lied);
    }),
  );

  it.effect("read alone, a server that is down stays a TransportError: one retries that", () =>
    Effect.gen(function* () {
      const { unanswered, Reads, message } = yield* setup;
      const error = yield* failure(unanswered.priceOf(GOLD).pipe(Effect.provide(Reads)));
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(error.message, message);
    }),
  );

  it.effect("a rule that keeps reverts does not keep a lookup with no answer", () =>
    Effect.gen(function* () {
      const { unanswered, Reads, down } = yield* setup;
      const Rules = Call.caching({
        functions: [Call.rule(Prices.priceOf, { timeToLive: () => "1 minute" })],
      });
      const read = Call.all([unanswered.priceOf(GOLD)], { mode: "result" });
      yield* Effect.andThen(read, read).pipe(Effect.provide([Reads, Rules]));
      assert.strictEqual(down.requests.length, 2);
    }),
  );
});
