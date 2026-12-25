import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Abi, Address, Call, Fn, type Hex, type _ } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { namehash } from "../../src/ens/name.ts";
import * as Resolver from "../../src/ens/resolver.ts";
import { Eth } from "../../src/rpc.ts";
import * as Compiled from "../fixtures/contracts/OffchainResolver.ts";
import { anvil } from "../harness/anvil.ts";
import { deploy } from "../harness/deploy.ts";
import * as FakeHttp from "./fakeHttp.ts";

// Offchain lookups end to end: a resolver on a node that reverts with `OffchainLookup`
// (`contracts/test/OffchainResolver.sol`), and a gateway that is scripted.

const configure = Fn.nonpayable<[urls: _, hops: _, sender: _, batched: _]>()("configure", {
  inputs: [Abi.array(Abi.string), Abi.uint256, Abi.address, Abi.bool],
});

/** How the resolver of a test asks for its lookups. */
interface Setup {
  readonly urls: ReadonlyArray<string>;
  /** How many lookups in a row. Default one. */
  readonly hops?: number;
  /** Who the lookup says is asking. Default the resolver itself. */
  readonly sender?: Address.Address;
  /** Whether the lookup is a batch, for the client to answer. */
  readonly batched?: boolean;
}

/** A resolver on the node, set up as a test needs it, and the names read through it. */
const setup = (
  { urls, hops = 1, sender = Address.zero, batched = false }: Setup,
  http: FakeHttp.FakeHttp,
) =>
  Effect.gen(function* () {
    const [from] = yield* Eth.accounts();
    const resolver = yield* deploy(Compiled);
    const { data } = yield* Call.encode({
      to: resolver,
      data: configure(urls, BigInt(hops), sender, batched),
    });
    yield* Eth.sendTransactionSync({ from: from!, to: resolver, data });
    return { resolver, names: Ens.layer({ resolver }).pipe(Layer.provide(http.layer)) };
  });

/** The call of a resolver that `Ens.text(name, key)` asks for, which a gateway is given. */
const textCall = (name: string, key: string) => Fn.encode(Resolver.text(namehash(name), key));

/** A text record as a gateway answers it. */
const record = (value: string) =>
  Effect.runSync(Effect.map(Abi.encode(Abi.string, value), (data) => FakeHttp.json({ data })));

const failure = <A, E>(
  effect: Effect.Effect<A, E, Ens.Ens>,
  names: Layer.Layer<Ens.Ens, never, any>,
) => Effect.flip(Effect.provide(effect, names));

anvil("offchain lookups on a node", (it) => {
  it.effect("a template with {data} is a GET, with the contract and the call in its place", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("from the gateway"));
      const { resolver, names } = yield* setup(
        { urls: ["https://gateway.test/{sender}/{data}.json"] },
        http,
      );
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("from the gateway"));
      const data = yield* textCall("name.eth", "url");
      assert.deepStrictEqual(http.requests, [
        {
          method: "GET",
          url: `https://gateway.test/${resolver}/${data}.json`,
          body: undefined,
          headers: {},
        },
      ]);
    }),
  );

  it.effect("any other template is a POST of the call and the contract", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("posted"));
      const { resolver, names } = yield* setup({ urls: ["https://gateway.test/lookup"] }, http);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("posted"));
      const [request] = http.requests;
      assert.deepStrictEqual(
        { ...request, headers: undefined },
        {
          method: "POST",
          url: "https://gateway.test/lookup",
          body: { data: yield* textCall("name.eth", "url"), sender: resolver },
          headers: undefined,
        },
      );
      // what the body is, and nothing of the program
      assert.deepStrictEqual(Object.keys(request!.headers), ["content-type"]);
    }),
  );

  it.effect("an address is resolved the same way", () =>
    Effect.gen(function* () {
      const [account] = yield* Eth.accounts();
      const answer = yield* Abi.encode(Abi.address, account!);
      const http = FakeHttp.make(() => FakeHttp.json({ data: answer }));
      const { names } = yield* setup({ urls: ["https://gateway.test/{sender}/{data}"] }, http);
      const found = yield* Effect.provide(Ens.address("name.eth"), names);
      assert.deepStrictEqual(found, Option.some(account));
    }),
  );

  it.effect("a 4xx stops the lookup: the next gateway is not asked", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ message: "no such name" }, 404));
      const urls = ["https://one.test/{sender}/{data}", "https://two.test/{sender}/{data}"];
      const { names } = yield* setup({ urls }, http);
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual(error._tag, "EnsError");
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://one.test/{sender}/{data} answered with HTTP status 404: no such name",
      );
      assert.strictEqual(http.requests.length, 1);
    }),
  );

  it.effect("a 5xx goes on to the next gateway", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        url.startsWith("https://one.test")
          ? new Response("down", { status: 503 })
          : record("second"),
      );
      const urls = ["https://one.test/{sender}/{data}", "https://two.test/{sender}/{data}"];
      const { names } = yield* setup({ urls }, http);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("second"));
      assert.deepStrictEqual(
        http.requests.map(({ url }) => new URL(url).host),
        ["one.test", "two.test"],
      );
    }),
  );

  it.effect("so does a gateway that cannot be reached, and one that answers what is not hex", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) => {
        if (url.startsWith("https://one.test")) return Effect.fail("connection refused");
        if (url.startsWith("https://two.test")) return FakeHttp.json({ data: "not hex" });
        return record("third");
      });
      const urls = ["one", "two", "three"].map((host) => `https://${host}.test/{sender}/{data}`);
      const { names } = yield* setup({ urls }, http);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("third"));
      assert.strictEqual(http.requests.length, 3);
    }),
  );

  it.effect("when no gateway answers, the lookup fails with what the last one did", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => new Response("down", { status: 500 }));
      const urls = ["https://one.test/{sender}/{data}", "https://two.test/{sender}/{data}"];
      const { names } = yield* setup({ urls }, http);
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://two.test/{sender}/{data} answered with HTTP status 500",
      );
      assert.strictEqual(http.requests.length, 2);
    }),
  );

  it.effect("a gateway that is not https is not asked", () =>
    Effect.gen(function* () {
      const { names } = yield* setup(
        { urls: ["http://gateway.test/{sender}/{data}"] },
        FakeHttp.none,
      );
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway http://gateway.test/{sender}/{data} gave no answer: it is not an https URL",
      );
    }),
  );

  it.effect("a lookup in the name of another contract is refused, and no gateway is asked", () =>
    Effect.gen(function* () {
      const other = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const urls = ["https://gateway.test/{sender}/{data}"];
      const { resolver, names } = yield* setup({ urls, sender: other }, FakeHttp.none);
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
      assert.strictEqual(
        error.message,
        `${resolver} asked for an offchain lookup in the name of ${other}`,
      );
    }),
  );

  it.effect("four lookups in a row are followed, each asked with what the last one answered", () =>
    Effect.gen(function* () {
      const answers: Array<Hex.Hex> = [];
      const http = FakeHttp.make(({ url }) => {
        // the fourth answer is the record: the others are what the next lookup asks with
        const data = (
          answers.length === 3
            ? Abi.encode(Abi.string, "after four")
            : Abi.encode(Abi.uint256, BigInt(answers.length))
        ).pipe(Effect.runSync);
        assert.isTrue(url.endsWith(answers.at(-1) ?? ""));
        answers.push(data);
        return FakeHttp.json({ data });
      });
      const { names } = yield* setup({ urls: ["https://gateway.test/{data}"], hops: 4 }, http);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("after four"));
      assert.strictEqual(http.requests.length, 4);
    }),
  );

  it.effect("a fifth lookup in a row is not: the read fails after four", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("again"));
      const { resolver, names } = yield* setup(
        { urls: ["https://gateway.test/{data}"], hops: 5 },
        http,
      );
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Resolver");
      assert.strictEqual(
        error.message,
        `${resolver} asked for more than 4 offchain lookups in a row`,
      );
      assert.strictEqual(http.requests.length, 4);
    }),
  );
});

anvil("a batch of offchain lookups, answered by the client", (it) => {
  const urls = ["https://gateway.test/{sender}/{data}"];

  it.effect("each query is asked of its own gateway: no batch gateway is", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => record("batched"));
      const { resolver, names } = yield* setup({ urls, batched: true }, http);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("batched"));
      const data = yield* textCall("name.eth", "url");
      assert.deepStrictEqual(
        http.requests.map(({ method, url }) => ({ method, url })),
        [{ method: "GET", url: `https://gateway.test/${resolver}/${data}` }],
      );
    }),
  );

  it.effect(
    "a gateway that refuses, with a 4xx, is an answer: the contract says there is none",
    () =>
      Effect.gen(function* () {
        const http = FakeHttp.make(() => FakeHttp.json({ message: "no such name" }, 404));
        const { names } = yield* setup({ urls, batched: true }, http);
        const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
        assert.deepStrictEqual(found, Option.none());
      }),
  );

  it.effect("a gateway that does not answer is a failure, not a name without a record", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => new Response("down", { status: 502 }));
      const { names } = yield* setup({ urls, batched: true }, http);
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://gateway.test/{sender}/{data} answered with HTTP status 502",
      );
    }),
  );

  it.effect("nor is one that is asked too often: the others are asked, and then it says so", () =>
    Effect.gen(function* () {
      const both = ["https://busy.test/{sender}/{data}", "https://other.test/{sender}/{data}"];
      const busy = () => FakeHttp.json({ message: "slow down" }, 429);
      const answers = FakeHttp.make(({ url }) =>
        url.startsWith("https://busy.test") ? busy() : record("other"),
      );
      const { names } = yield* setup({ urls: both, batched: true }, answers);
      const found = yield* Effect.provide(Ens.text("name.eth", "url"), names);
      assert.deepStrictEqual(found, Option.some("other"));

      const refuses = FakeHttp.make(busy);
      const none = yield* setup({ urls: both, batched: true }, refuses);
      const error = yield* failure(Ens.text("name.eth", "url"), none.names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://other.test/{sender}/{data} answered with HTTP status 429: slow down",
      );
      assert.lengthOf(refuses.requests, 2);
    }),
  );

  it.effect("nor is one that cannot be reached", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.fail("connection refused"));
      const { names } = yield* setup({ urls, batched: true }, http);
      const error = yield* failure(Ens.text("name.eth", "url"), names);
      assert.strictEqual((error as Ens.Error).reason._tag, "Gateway");
      assert.strictEqual(
        error.message,
        "The gateway https://gateway.test/{sender}/{data} gave no answer: it cannot be reached, or it answered with a redirect",
      );
    }),
  );
});
