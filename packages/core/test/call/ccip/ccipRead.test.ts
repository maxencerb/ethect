import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { encodeErrorResult, encodeFunctionData, parseAbi } from "viem";
import {
  Abi,
  type Address,
  Call,
  Err,
  Fn,
  type Hex,
  Revert,
  type RpcError,
  Transport,
  TransportError,
} from "../../../src/index.ts";
import { unknown } from "../../../src/contract/internal/revert.ts";
import * as FakeHttp from "../../ens/fakeHttp.ts";
import * as Names from "../../ens/names.ts";
import { word } from "../fakeNode.ts";

// `Call.ccipRead` over a reader and servers that are both scripted.

const CALLBACK = "0xaabbccdd";
const WRONG = "0x00000000000000000000000000000000000000ff";

/** The address of a contract, by its place. */
const at = (place: number) => `0x${place.toString(16).padStart(40, "0")}` as Address.Address;

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node cannot be reached",
});

/** What a contract reverts with to ask `urls`, in order, in the name of `sender`. */
const asks = (urls: string | ReadonlyArray<string>, sender: string, callData: Hex.Hex = "0x1234") =>
  Effect.fail(
    unknown(
      encodeErrorResult({
        abi: Names.universal,
        errorName: "OffchainLookup",
        args: [sender as Address.Address, [urls].flat(), callData, CALLBACK, "0x"],
      }),
    ),
  );

type Answer = Effect.Effect<
  Hex.Hex,
  Revert.Unknown | TransportError.TransportError | RpcError.RpcError
>;

const isCallback = ({ data }: Call.Request) => data.startsWith(CALLBACK);

/** Reads of `answer`, with the lookups they revert with followed on `http`. */
const reads = (
  answer: (request: Call.Request) => Answer,
  http: FakeHttp.FakeHttp,
  options?: Call.CcipRead,
  below = Call.reader({ call: answer }),
) =>
  Effect.provide(
    Call.ccipRead(options).pipe(
      Layer.provide(http.layer),
      Layer.provide(below),
      Layer.merge(
        Layer.succeed(Transport.Transport)(
          Transport.Transport.of({ request: () => Effect.die("only the reader is asked") }),
        ),
      ),
    ),
  );

const raw = (to: Address.Address) => Call.raw({ to, data: "0x01" });

/** A contract that asks `urls`, then gives back what they answered. */
const asking =
  (...urls: ReadonlyArray<string>) =>
  (request: Call.Request): Answer =>
    isCallback(request) ? Effect.succeed(request.data) : asks(urls, request.to!);

/** What a read of a contract that asks `urls` fails with. */
const failing = (
  urls: ReadonlyArray<string>,
  http: FakeHttp.FakeHttp,
  options?: Call.CcipRead,
): Effect.Effect<TransportError.TransportError, Hex.Hex> =>
  raw(at(1)).pipe(
    reads(asking(...urls), http, options),
    Effect.flip,
    Effect.map((error) => {
      assert.instanceOf(error, TransportError.TransportError);
      return error;
    }),
  );

describe("the hosts Call.ccipRead asks", () => {
  /** Whether a server is asked at a URL. */
  const isAsked = (url: string, options?: Call.CcipRead) =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      yield* Effect.exit(raw(at(1)).pipe(reads(asking(url), http, options)));
      return http.requests.length > 0;
    });

  it.effect("one that is not named is passed over, and the next is asked", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const urls = ["https://elsewhere.test/{data}", "https://prices.test/{data}"];
      yield* raw(at(1)).pipe(reads(asking(...urls), http, { hosts: ["prices.test"] }));
      assert.deepStrictEqual(
        http.requests.map(({ url }) => url),
        ["https://prices.test/0x1234"],
      );
      const error = yield* failing(urls, FakeHttp.none, { hosts: [] });
      assert.deepStrictEqual(error.reason, { _tag: "Unreachable" });
    }),
  );

  it.effect("a host is compared whole, after the contract's values are in the URL", () =>
    Effect.gen(function* () {
      const allowed = { hosts: ["Prices.Example.com"] };
      assert.isTrue(yield* isAsked("https://prices.example.com/{data}", allowed));
      assert.isTrue(yield* isAsked("https://prices.example.com:443/{data}", allowed));
      for (const url of [
        "https://prices.example.com.evil.test/{data}",
        "https://prices.example.com@evil.test/{data}",
        "https://evil.test/prices.example.com/{data}",
        "https://prices.example.com:8443/{data}",
        "https://sub.prices.example.com/{data}",
        "https://{data}.evil.test/",
        "https://user:password@prices.example.com/{data}",
        "http://prices.example.com/{data}",
        "file://prices.example.com/{data}",
        "prices.example.com/{data}",
      ]) {
        assert.isFalse(yield* isAsked(url, allowed), url);
      }
    }),
  );

  it.effect("with none named, a server has a domain name: no address, and no name alone", () =>
    Effect.gen(function* () {
      assert.isTrue(yield* isAsked("https://prices.example.com./{data}"));
      for (const host of [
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
        // a URL takes them, and DNS has none of them
        "-a.example.com",
        "a-.example.com",
        ".example.com",
        `${"a".repeat(64)}.example.com`,
      ]) {
        const url = `https://${host}/{data}`;
        assert.strictEqual(
          (yield* failing([url], FakeHttp.none)).message,
          `The gateway ${url} gave no answer: ${new URL(url).host} is not a domain name, and is asked only when the program names it in its hosts`,
        );
      }
      // named, it is asked
      const url = "https://10.0.0.1:8443/{data}";
      assert.isTrue(yield* isAsked(url, { hosts: ["10.0.0.1:8443"] }));
    }),
  );

  // the one the program reads with follows the lookup, and the one below leaves it alone
  it.effect.each([
    { at: "neither", asked: "any.test" },
    { at: "the one above", above: ["above.test"], asked: "above.test" },
    { at: "the one below", below: ["below.test"], asked: "any.test" },
    { at: "both", above: ["above.test"], below: ["below.test"], asked: "above.test" },
  ])("of two layers, with hosts at $at: $asked is asked", (pair) =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const answer = asking("https://any.test/", "https://below.test/", "https://above.test/");
      const below = Call.ccipRead({ hosts: pair.below }).pipe(
        Layer.provide(http.layer),
        Layer.provide(Call.reader({ call: answer })),
      );
      const read = reads(answer, http, { hosts: pair.above }, below);
      yield* raw(at(1)).pipe(read);
      yield* Call.all([raw(at(1))]).pipe(read);
      assert.deepStrictEqual(
        http.requests.map(({ url }) => new URL(url).host),
        [pair.asked, pair.asked],
      );
    }),
  );

  it.effect("with none named, a name that only a private network has is not asked", () =>
    Effect.gen(function* () {
      for (const host of [
        "metadata.google.internal",
        "app.localhost:8443",
        "printer.local.",
        "api.default.svc.cluster.local",
        "Router.Home.Arpa",
        "nas.lan",
      ]) {
        const url = `https://${host}/{data}`;
        assert.strictEqual(
          (yield* failing([url], FakeHttp.none)).message,
          `The gateway ${url} gave no answer: ${new URL(url).host} is a name of a private network, and is asked only when the program names it in its hosts`,
        );
        assert.isTrue(yield* isAsked(url, { hosts: [new URL(url).host] }), host);
      }
      // the end of a name alone says so
      assert.isTrue(yield* isAsked("https://internal.local.example.com/{data}"));
    }),
  );

  it.effect("this machine is asked only once the program names it", () =>
    Effect.gen(function* () {
      const url = "http://127.0.0.1:8787/{data}";
      assert.strictEqual(
        (yield* failing([url], FakeHttp.none)).message,
        `The gateway ${url} gave no answer: it is not an https URL`,
      );
      assert.isTrue(yield* isAsked(url, { hosts: ["127.0.0.1:8787"] }));
    }),
  );
});

describe("a server with no answer, in a read by Call.ccipRead", () => {
  const url = "https://gateway.test/{data}";

  // the limits themselves are those of ENS too: `test/ens/ccip.test.ts` has the others
  it.effect("is a TransportError that says which, after ten seconds", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        failing(
          [url],
          FakeHttp.make(() => Effect.never),
        ),
      );
      yield* TestClock.adjust("10 seconds");
      const error = yield* Fiber.join(fiber);
      const why = `The gateway ${url} gave no answer: it did not answer within 10 seconds`;
      assert.strictEqual(error.message, why);
      assert.deepStrictEqual(error.reason, { _tag: "Unreachable" });
    }),
  );

  it.effect.each([
    [400, 1],
    [500, 2],
  ] as const)("a status of %i, with the hex of an answer, is none: %i asked", ([status, asked]) =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        FakeHttp.json({ data: "0x12" }, url.includes("first.test") ? status : 200),
      );
      const urls = ["https://first.test/{data}", "https://second.test/{data}"];
      yield* Effect.exit(raw(at(1)).pipe(reads(asking(...urls), http)));
      assert.lengthOf(http.requests, asked);
    }),
  );

  it.effect("says its status: a 4xx stops the lookup, a 5xx goes on to the next", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        url.includes("no.test")
          ? FakeHttp.json({ message: "no such price" }, 404)
          : url.includes("down.test")
            ? FakeHttp.json({}, 503)
            : FakeHttp.json({ data: "0x12" }),
      );
      const [no, down, good] = ["no", "down", "good"].map((name) => `https://${name}.test/{data}`);
      yield* raw(at(1)).pipe(reads(asking(down!, good!), http));
      assert.strictEqual(http.requests.length, 2);
      const refused = yield* failing([no!, good!], http);
      assert.strictEqual(http.requests.length, 3);
      assert.strictEqual(
        refused.message,
        `The gateway ${no} answered with HTTP status 404: no such price`,
      );
      assert.deepStrictEqual(refused.reason, {
        _tag: "HttpStatus",
        status: 404,
        body: '{"message":"no such price"}',
      });
      const silent = yield* failing([down!], http);
      assert.strictEqual(silent.message, `The gateway ${down} answered with HTTP status 503`);
    }),
  );

  it.effect("half a byte is no answer", () =>
    Effect.gen(function* () {
      const error = yield* failing(
        [url],
        FakeHttp.make(() => FakeHttp.json({ data: "0x123" })),
      );
      assert.strictEqual(error.message, `The gateway ${url} answered what is not hex`);
      assert.deepStrictEqual(error.reason, { _tag: "MalformedResponse", body: '{"data":"0x123"}' });
    }),
  );
});

describe("a function with a rule, read by Call.ccipRead", () => {
  const priceOf = Fn.view<[id: bigint]>()("priceOf", {
    inputs: [Abi.uint256],
    outputs: Abi.bytes32,
    cache: { timeToLive: () => "1 minute" },
  });
  const twice = (http: FakeHttp.FakeHttp) => {
    const read = Call.all([priceOf(1n).at(at(1))], { mode: "result" });
    const answer = (request: Call.Request): Answer =>
      isCallback(request)
        ? Effect.succeed(word(5n))
        : asks("https://gateway.test/{data}", request.to!);
    return Effect.all([read, read]).pipe(reads(answer, http), Effect.provide(Call.caching({})));
  };

  it.effect("asks the server once for an answer it keeps", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const [[first], [second]] = yield* twice(http);
      assert.deepStrictEqual([first, second], Array(2).fill(Result.succeed(word(5n))));
      assert.strictEqual(http.requests.length, 1);
    }),
  );

  it.effect("keeps no lookup with no answer, also when it keeps reverts", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({}, 503));
      const [[first]] = yield* twice(http);
      assert.isTrue(Result.isFailure(first));
      assert.strictEqual(http.requests.length, 2);
    }),
  );
});

describe("Call.ccipRead in a Call.all", () => {
  it.effect("a node that fails the call back fails that call alone, and says it", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const answer = (request: Call.Request): Answer => {
        if (request.to === at(1)) return Effect.succeed("0x01");
        return isCallback(request)
          ? Effect.fail(down)
          : asks("https://gateway.test/{data}", request.to!);
      };
      const outcomes = yield* Call.all([raw(at(1)), raw(at(2))], { mode: "result" }).pipe(
        reads(answer, http),
      );
      assert.deepStrictEqual(outcomes[0], Result.succeed("0x01"));
      const error = Result.getOrThrow(Result.flip(outcomes[1])) as Revert.Unknown;
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.cause, down);
    }),
  );

  const readers = {
    "the reader that batches, or one of `call` alone": false,
    "a reader with callMany": true,
  };

  it.effect.each(Object.entries(readers))("fails its own call alone, on %s", ([, many]) =>
    Effect.gen(function* () {
      // a read, a contract that lies about who asks, one whose server is down, and one that is fine
      const answer = (request: Call.Request): Answer => {
        if (request.to === at(1)) return Effect.succeed("0x01");
        if (request.to === at(2)) return asks("https://up.test/{data}", WRONG);
        const url = `https://${request.to === at(3) ? "down" : "up"}.test/{data}`;
        return isCallback(request) ? Effect.succeed("0x02") : asks(url, request.to!);
      };
      const sizes: Array<number> = [];
      const below = Call.reader({
        call: answer,
        ...(many && {
          callMany: (requests: ReadonlyArray<Call.Request>) => {
            sizes.push(requests.length);
            return Effect.forEach(requests, (request) =>
              answer(request).pipe(
                Effect.map((data) => Result.succeed(data)),
                Effect.catchTag("RevertUnknown", (revert) => Effect.succeed(Result.fail(revert))),
              ),
            );
          },
        }),
      });
      const http = FakeHttp.make(({ url }) =>
        url.includes("down") ? FakeHttp.json({}, 503) : FakeHttp.json({ data: "0x12" }),
      );
      const calls = [1, 2, 3, 4].map((place) => raw(at(place)));
      const outcomes = yield* Call.all(calls, { mode: "result" }).pipe(
        reads(answer, http, {}, below),
      );
      assert.deepStrictEqual(sizes, many ? [4] : []);
      assert.deepStrictEqual(
        [outcomes[0], outcomes[3]],
        [Result.succeed("0x01"), Result.succeed("0x02")],
      );
      const [lied, silent] = outcomes.slice(1, 3).map((outcome) => {
        const error = Result.getOrThrow(Result.flip(outcome));
        assert.instanceOf(error, Revert.Unknown);
        assert.strictEqual(error.selector, "0x556f1830");
        assert.instanceOf(error.cause, TransportError.TransportError);
        assert.isTrue(error.message.endsWith(`. ${error.cause.message}`));
        return error;
      });
      const why = `${at(2)} asked for an offchain lookup in the name of ${WRONG}`;
      assert.strictEqual(lied!.cause?.message, why);
      const down = "The gateway https://down.test/{data} answered with HTTP status 503";
      assert.strictEqual(silent!.cause?.message, down);
      // without the mode, the first of them is the failure of the whole
      const error = yield* Call.all(calls).pipe(reads(answer, http, {}, below), Effect.flip);
      assert.deepStrictEqual(error, lied);
    }),
  );

  it.effect("a node that does not answer the calls fails the whole", () =>
    Effect.gen(function* () {
      const answer = ({ to }: Call.Request): Answer =>
        to === at(1) ? Effect.succeed("0x01") : Effect.fail(down);
      const error = yield* Call.all([raw(at(1)), raw(at(2))], { mode: "result" }).pipe(
        reads(answer, FakeHttp.none),
        Effect.flip,
      );
      assert.strictEqual(error, down);
    }),
  );

  it.effect("a revert that is no lookup is the contract's, with no cause", () =>
    Effect.gen(function* () {
      const outcomes = yield* Call.all([raw(at(1))], { mode: "result" }).pipe(
        reads(() => Effect.fail(unknown("0x12345678")), FakeHttp.none),
      );
      const error = Result.getOrThrow(Result.flip(outcomes[0]!));
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.data, "0x12345678");
      assert.isUndefined(error.cause);
    }),
  );

  it.effect("given up, it stops the servers it asked", () =>
    Effect.gen(function* () {
      let stopped = 0;
      const http = FakeHttp.make(() =>
        Effect.onInterrupt(Effect.never, () => Effect.sync(() => stopped++)),
      );
      const answer = ({ to }: Call.Request): Answer => asks("https://gateway.test/{data}", to!);
      const fiber = yield* Call.all([raw(at(1)), raw(at(2))]).pipe(
        reads(answer, http),
        Effect.forkChild,
      );
      while (http.requests.length < 2) yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      assert.strictEqual(stopped, 2);
    }),
  );
});

describe("the servers of a Call.ccipRead", () => {
  /** Servers that take nine seconds, and how many were asked at once at most. */
  const slow = () => {
    const seen = { now: 0, most: 0 };
    const http = FakeHttp.make(() =>
      Effect.sync(() => (seen.most = Math.max(seen.most, ++seen.now))).pipe(
        Effect.andThen(Effect.sleep("9 seconds")),
        Effect.andThen(Effect.sync(() => (seen.now--, FakeHttp.json({ data: "0x12" })))),
      ),
    );
    return { seen, http };
  };
  const answer = (request: Call.Request): Answer =>
    isCallback(request) ? Effect.succeed("0x01") : asks("https://gateway.test/{data}", request.to!);

  it.effect("are asked sixteen at once, and a lookup that waits its turn loses no time", () =>
    Effect.gen(function* () {
      const { seen, http } = slow();
      const calls = Array.from({ length: 80 }, (_, index) => raw(at(index + 1)));
      const fiber = yield* Call.all(calls).pipe(reads(answer, http), Effect.forkChild);
      yield* TestClock.adjust("9 seconds");
      assert.strictEqual(http.requests.length, 32);
      // five rounds: the last lookups leave at 36 seconds, and have their thirty from there
      yield* TestClock.adjust("36 seconds");
      assert.strictEqual((yield* Fiber.join(fiber)).length, 80);
      assert.strictEqual(seen.most, 16);
    }),
  );

  it.effect("the same sixteen are for the reads made one by one", () =>
    Effect.gen(function* () {
      const { seen, http } = slow();
      const each = Array.from({ length: 40 }, (_, index) => raw(at(index + 1)));
      const fiber = yield* Effect.all(each, { concurrency: "unbounded" }).pipe(
        reads(answer, http),
        Effect.forkChild,
      );
      yield* TestClock.adjust("27 seconds");
      assert.strictEqual((yield* Fiber.join(fiber)).length, 40);
      assert.strictEqual(seen.most, 16);
    }),
  );
});

describe("a lookup whose servers never answer", () => {
  it.effect("is given up by the timeout of the program, also while it waits for a place", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => Effect.never);
      const answer = ({ to }: Call.Request): Answer => asks("https://silent.test/{data}", to!);
      yield* Effect.gen(function* () {
        for (let index = 1; index <= 16; index++) {
          yield* Effect.forkChild(Effect.exit(raw(at(index))), { startImmediately: true });
        }
        yield* TestClock.adjust("1 second");
        const waiting = yield* raw(at(17)).pipe(
          Effect.timeoutOption("5 seconds"),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* TestClock.adjust("5 seconds");
        assert.isTrue((yield* Fiber.join(waiting))._tag === "None");
        assert.lengthOf(http.requests, 16);
      }).pipe(reads(answer, http));
    }),
  );

  it.effect("has four of the sixteen places, however many it asks: another one is answered", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(({ url }) =>
        url.includes("silent") ? Effect.never : FakeHttp.json({ data: "0x12" }),
      );
      const queries = Array.from({ length: 40 }, (_, index) => ({
        sender: at(1),
        urls: [`https://silent${index}.test/{data}`],
        data: "0x11" as Hex.Hex,
      }));
      const batch = encodeFunctionData({
        abi: parseAbi([
          "function query((address sender, string[] urls, bytes data)[] queries) view returns (bool[], bytes[])",
        ]),
        args: [queries],
      });
      const answer = (request: Call.Request): Answer => {
        if (isCallback(request)) return Effect.succeed("0x01");
        return request.to === at(7)
          ? asks("https://gateway.test/{data}", at(7))
          : asks("x-batch-gateway:true", request.to!, batch);
      };
      yield* Effect.gen(function* () {
        for (const contract of [1, 2, 3]) {
          yield* Effect.forkChild(Effect.exit(raw(at(contract))), { startImmediately: true });
        }
        yield* TestClock.adjust("1 second");
        assert.lengthOf(http.requests, 12);
        assert.strictEqual(yield* raw(at(7)), "0x01");
      }).pipe(reads(answer, http));
    }),
  );
});

describe("a lookup that is followed", () => {
  it.effect("is answered to the contract at the block of the read, under its options", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const requests: Array<Call.Request> = [];
      const answer = (request: Call.Request) => {
        requests.push(request);
        return asking("https://gateway.test/{data}")(request);
      };
      const from = at(9);
      yield* raw(at(1)).pipe(Call.block(5n), Call.from(from), reads(answer, http));
      assert.deepStrictEqual(
        requests.map((request) => [isCallback(request), request.block, request.from]),
        [
          [false, 5n, from],
          [true, 5n, from],
        ],
      );
    }),
  );
});

describe("a lookup that is not one to follow", () => {
  it.effect("is the fifth in a row, and one in the name of another contract", () =>
    Effect.gen(function* () {
      const http = FakeHttp.make(() => FakeHttp.json({ data: "0x12" }));
      const again = ({ to }: Call.Request): Answer => asks("https://gateway.test/{data}", to!);
      const error = yield* raw(at(1)).pipe(reads(again, http), Effect.flip);
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.selector, "0x556f1830");
      const why = `${at(1)} asked for more than 4 offchain lookups in a row`;
      assert.strictEqual(error.cause?.message, why);
      assert.strictEqual(http.requests.length, 4);
      const other = (): Answer => asks("https://gateway.test/{data}", WRONG);
      const lied = yield* raw(at(1)).pipe(reads(other, FakeHttp.none), Effect.flip);
      assert.instanceOf(lied, Revert.Unknown);
      assert.include(lied.cause?.message, `in the name of ${WRONG}`);
    }),
  );

  it.effect("is written by a Schema with its cause, and read back", () =>
    Effect.gen(function* () {
      const answer = (): Answer => asks("https://gateway.test/{data}", WRONG);
      const error = yield* raw(at(1)).pipe(reads(answer, FakeHttp.none), Effect.flip);
      assert.instanceOf(error, Revert.Unknown);
      const text = Schema.fromJsonString(Schema.toCodecJson(Err.schema(Revert.Unknown)));
      const back = yield* Schema.decodeUnknownEffect(text)(yield* Schema.encodeEffect(text)(error));
      assert.instanceOf(back, Revert.Unknown);
      assert.instanceOf(back.cause, TransportError.TransportError);
      // the read is not written
      const how = `with data no declared error matches: ${error.data}. ${error.cause?.message}`;
      assert.strictEqual(back.message, `Reverted ${how}`);
      assert.strictEqual(error.message, `0x01 at ${at(1)} reverted ${how}`);
    }),
  );
});
