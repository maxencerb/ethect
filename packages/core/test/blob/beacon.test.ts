import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { Blob, type Hash, type Hex } from "../../src/index.ts";
import { type Asked, json, make } from "../ens/fakeHttp.ts";
import { blobOf, first, second, sidecarOf } from "../fixtures/blobs.ts";
import { cut } from "../harness/cut.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { endless } from "../harness/endless.ts";
import * as MockFetch from "../harness/mockFetch.ts";

const GENESIS = 1_606_824_023;
/** The slot of the block below, 12 seconds each. */
const SLOT = 11_000_000;
const blockTimestamp = BigInt(GENESIS + 12 * SLOT);
const transaction = `0x${"7a".repeat(32)}` as Hash.Hash;

const genesis = { data: { genesis_time: String(GENESIS), genesis_fork_version: "0x00000000" } };
const spec = {
  data: { SECONDS_PER_SLOT: "12", SLOT_DURATION_MS: "12000", PRESET_BASE: "mainnet" },
};

/** The blobs of the fixtures by the name they have on chain. */
const named = Effect.map(sidecarOf(first, second), ({ versionedHashes: [one, two] }) => ({
  one: one!,
  two: two!,
  blobs: new Map<string, Hex.Hex>([
    [one!, blobOf(first)],
    [two!, blobOf(second)],
  ]),
}));

const pathOf = ({ url }: Asked) => new URL(url).pathname;

/** A beacon node. `answers` replaces what it says to a path that ends like a key. */
const node = (
  blobs: ReadonlyMap<string, Hex.Hex>,
  answers: Readonly<Record<string, () => Response | Effect.Effect<Response, unknown>>> = {},
) =>
  make((asked) => {
    const path = pathOf(asked);
    const own = Object.entries(answers).find(([end]) => path.endsWith(end));
    if (own !== undefined) return own[1]();
    if (path.endsWith("/beacon/genesis")) return json(genesis);
    if (path.endsWith("/config/spec")) return json(spec);
    const blob = blobs.get(new URL(asked.url).searchParams.get("versioned_hashes") ?? "");
    return path.endsWith(`/beacon/blobs/${SLOT}`)
      ? json({
          execution_optimistic: false,
          finalized: true,
          data: blob === undefined ? [] : [blob],
        })
      : json({ code: 404, message: "Block not found" }, 404);
  });

type Node = ReturnType<typeof node>;

const read = (hashes: ReadonlyArray<Hash.Hash>, timestamp = blockTimestamp) =>
  Blob.Source.use((source) => source.blobs({ transaction, blockTimestamp: timestamp, hashes }));

const over = (from: Node, url: string | Redacted.Redacted<string> = "https://beacon.example") =>
  Effect.provide(Blob.beacon(url).pipe(Layer.provide(from.layer)));

describe("Blob.beacon", () => {
  it.effect("asks for each blob by its name, at the slot of the block, in the order asked", () =>
    Effect.gen(function* () {
      const { one, two, blobs } = yield* named;
      const beacon = node(blobs);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* read([two, one]), [blobOf(second), blobOf(first)]);
        // the same blob twice is asked for twice, and given twice
        assert.deepStrictEqual(yield* read([one, one]), [blobOf(first), blobOf(first)]);
      }).pipe(over(beacon, "https://beacon.example/node/?apikey=k"));
      assert.deepStrictEqual(
        beacon.requests.map(({ method, url }) => `${method} ${url}`),
        [
          "GET https://beacon.example/node/eth/v1/beacon/genesis?apikey=k",
          "GET https://beacon.example/node/eth/v1/config/spec?apikey=k",
          ...[two, one, one, one].map(
            (hash) =>
              `GET https://beacon.example/node/eth/v1/beacon/blobs/${SLOT}?apikey=k&versioned_hashes=${hash}`,
          ),
        ],
      );
    }),
  );

  it.effect(
    "finds the slot from the seconds of one when a node does not say it in milliseconds",
    () =>
      Effect.gen(function* () {
        const { one, blobs } = yield* named;
        const older = node(blobs, {
          "/config/spec": () => json({ data: { SECONDS_PER_SLOT: "12" } }),
        });
        assert.deepStrictEqual(yield* read([one]).pipe(over(older)), [blobOf(first)]);
        const neither = node(blobs, { "/config/spec": () => json({ data: {} }) });
        const error = yield* Effect.flip(read([one]).pipe(over(neither)));
        assert.strictEqual(error.reason._tag, "Unreachable");
        assert.include(error.message, "does not say how long a slot lasts");
      }),
  );

  it.effect("a slot lasts what the node says in milliseconds, when it says both", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      const faster = { SLOT_DURATION_MS: "6000", SECONDS_PER_SLOT: "12" };
      const beacon = node(blobs, { "/config/spec": () => json({ data: faster }) });
      const half = BigInt(GENESIS + 6 * SLOT);
      assert.deepStrictEqual(yield* read([one], half).pipe(over(beacon)), [blobOf(first)]);
    }),
  );

  it.effect("a slot that lasts no time is no answer", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      const beacon = node(blobs, {
        "/config/spec": () => json({ data: { SECONDS_PER_SLOT: "0" } }),
      });
      const error = yield* Effect.flip(read([one])).pipe(over(beacon));
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "does not say how long a slot lasts");
    }),
  );

  it.effect("takes one blob for a name: the same one twice, and never two that differ", () =>
    Effect.gen(function* () {
      const { one } = yield* named;
      const giving = (...data: ReadonlyArray<Hex.Hex>) =>
        node(new Map(), { [`/blobs/${SLOT}`]: () => json({ data }) });
      const twice = giving(blobOf(first), blobOf(first));
      assert.deepStrictEqual(yield* read([one]).pipe(over(twice)), [blobOf(first)]);
      const two = giving(blobOf(first), blobOf(second));
      const error = yield* Effect.flip(read([one]).pipe(over(two)));
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.include(error.message, "gave 2 blobs that differ for the name");
    }),
  );

  it.effect("waits 30 seconds for an answer, and no longer", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      for (const path of ["/beacon/genesis", "/config/spec", `/blobs/${SLOT}`]) {
        const hanging = node(blobs, { [path]: () => Effect.never });
        const fiber = yield* Effect.forkChild(Effect.flip(read([one])).pipe(over(hanging)));
        yield* TestClock.adjust("29 seconds");
        assert.isUndefined(fiber.pollUnsafe(), path);
        yield* TestClock.adjust("1 second");
        const error = yield* Fiber.join(fiber);
        assert.strictEqual(error.reason._tag, "Unreachable", path);
        assert.include(error.message, "beacon.example did not answer in 30 seconds", path);
      }
    }),
  );

  it.effect("asks for the clock of the chain again when the read that asked was cut", () =>
    Effect.gen(function* () {
      const { blobs, one } = yield* named;
      let isCut = true;
      const beacon = node(blobs, {
        "/beacon/genesis": () => (isCut ? Effect.never : json(genesis)),
      });
      yield* Effect.gen(function* () {
        yield* cut(read([one]));
        assert.lengthOf(beacon.requests, 2);
        isCut = false;
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(yield* read([one]), [blobs.get(one)!]);
        // it is kept from then on
        assert.deepStrictEqual(yield* read([one]), [blobs.get(one)!]);
        assert.lengthOf(beacon.requests, 6);
      }).pipe(over(beacon));
    }),
  );

  it.effect("says that a blob is not there, whichever way the node says it", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      const nodes = {
        // it has the block, and not the blob: it keeps a part of each
        part: node(new Map()),
        // it has not the block: older than what it keeps, or a slot without one
        gone: node(blobs, { [`/blobs/${SLOT}`]: () => json({ code: 404, message: "gone" }, 404) }),
        // what it gives is no blob
        short: node(new Map([[one, "0x00"]])),
      };
      for (const [name, beacon] of Object.entries(nodes)) {
        const error = yield* Effect.flip(read([one]).pipe(over(beacon)));
        assert.strictEqual(error.reason._tag, "NotFound", name);
        assert.include(error.message, "beacon.example", name);
      }
      // the block is at the time of no slot of this node: it follows another chain
      const other = yield* Effect.flip(read([one], blockTimestamp + 5n).pipe(over(node(blobs))));
      const before = yield* Effect.flip(read([one], 1n).pipe(over(node(blobs))));
      for (const error of [other, before]) {
        assert.strictEqual(error.reason._tag, "NotFound");
        assert.include(error.message, "is of another chain");
      }
    }),
  );

  it.effect(
    "fails when the node gives no answer that can be read, and asks again the next time",
    () =>
      Effect.gen(function* () {
        const { one, blobs } = yield* named;
        let up = false;
        const answers = {
          silent: () => Effect.fail(new Error("ECONNREFUSED")),
          refusing: () => json({ code: 500, message: "syncing" }, 500),
          // it is no beacon node, and does not say that a blob is gone
          another: () => json({ code: 404, message: "not found" }, 404),
          page: () => new Response("<html>", { status: 200 }),
          other: () => json({ data: "?" }),
        };
        for (const [name, answer] of Object.entries(answers)) {
          up = false;
          const beacon = node(blobs, {
            "/beacon/genesis": () => (up ? json(genesis) : answer()),
          });
          yield* Effect.gen(function* () {
            const error = yield* Effect.flip(read([one]));
            assert.strictEqual(error.reason._tag, "Unreachable", name);
            // a failure is not kept: the node is asked when the chain began once more
            up = true;
            assert.deepStrictEqual(yield* read([one]), [blobOf(first)]);
          }).pipe(over(beacon));
        }
      }),
  );

  it.effect("is read up to 32 MiB: a node may never end its answer", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      const { response, seen } = endless();
      const beacon = node(blobs, { "/config/spec": () => response });
      const error = yield* Effect.flip(read([one]).pipe(over(beacon)));
      assert.strictEqual(error.reason._tag, "Unreachable");
      assert.isTrue(seen.isLeft);
      assert.isBelow(seen.sent, 40 * 1024 * 1024);
    }),
  );

  it.effect("does not follow a node that redirects, and says where to", () =>
    Effect.gen(function* () {
      const { one } = yield* named;
      const location = `https://eu.beacon.example/eth/v1/beacon/genesis?key=${marker}`;
      // `fetch` goes to the other node by itself, unless it is told not to
      const layer = MockFetch.make(({ init }) =>
        Effect.succeed(
          init.redirect === "manual"
            ? new Response(null, { status: 307, headers: { location } })
            : json(genesis),
        ),
      );
      const secret = Redacted.make(`https://beacon.example/${marker}`);
      for (const [url, where] of [
        ["https://beacon.example", " to eu.beacon.example"],
        [secret, ""],
      ] as const) {
        const error = yield* Effect.flip(read([one]).pipe(over({ requests: [], layer }, url)));
        assert.deepStrictEqual(error.reason, { _tag: "Unreachable" });
        assert.include(
          error.message,
          `redirects${where}, and is not followed: give the URL it leads to`,
        );
        assert.notInclude(error.message, marker);
      }
    }),
  );

  it.effect("and never says its URL, when that is a secret", () =>
    Effect.gen(function* () {
      const { one, blobs } = yield* named;
      const url = Redacted.make(`https://user:${marker}@beacon.example/${marker}?key=${marker}`);
      const nodes = [
        node(new Map()),
        node(blobs, { "/config/spec": () => json({}, 401) }),
        node(blobs, { "/config/spec": () => new Response(`no ${marker}`, { status: 200 }) }),
        node(blobs, { "/beacon/genesis": () => Effect.fail(new Error(`GET /${marker}`)) }),
      ];
      for (const beacon of nodes)
        assertSealed(yield* observed(read([one]).pipe(over(beacon, url))));
      const broken = Redacted.make(`not a url ${marker}`);
      assertSealed(yield* observed(read([one]).pipe(over(node(blobs), broken))));
    }),
  );
});
