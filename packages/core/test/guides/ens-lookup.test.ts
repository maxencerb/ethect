import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Address, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Eth } from "../../src/rpc.ts";
import * as Recorded from "../ens/recorded.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { programs } from "../harness/page.ts";
import { alone } from "../harness/transports.ts";

// The files of `guides/ens-lookup`, taken from the page. The node and the gateways answer from the
// lookups recorded on mainnet (`test/fixtures/ens/lookups/`), and a request that was not recorded
// fails the test. Nothing here reaches a network.

interface Guide {
  readonly recipient: (
    typed: string,
  ) => Effect.Effect<
    Option.Option<Address.Address>,
    { readonly _tag: string; readonly message: string },
    Ens.Ens
  >;
  readonly profile: (
    account: Address.Address,
  ) => Effect.Effect<
    { readonly label: string; readonly avatar?: string; readonly url?: string },
    unknown,
    Ens.Ens
  >;
}

const guide = programs<Guide>("guides/ens-lookup", ["recipient.ts", "profile.ts"]);

const recordings = Recorded.all();
const recorded = (...files: ReadonlyArray<string>) => {
  const found = files.map((file) => recordings.find((recording) => recording.file === file)!);
  return {
    ...found[0]!,
    calls: found.flatMap((recording) => recording.calls),
    fetches: found.flatMap((recording) => recording.fetches),
  };
};
/** Names of which nothing is recorded: a request for any fails the test. */
const silent = Recorded.replay({ ...recorded("address"), calls: [], fetches: [] });

const VITALIK = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");

describe("guides/ens-lookup", () => {
  it.effect("recipient.ts: an address is itself, and nothing is asked", () =>
    Effect.gen(function* () {
      const { recipient } = yield* guide;
      const typed = " 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 ";
      const found = yield* recipient(typed).pipe(Effect.provide(silent.layer));
      assert.deepStrictEqual(found, Option.some(VITALIK));
    }),
  );

  it.effect("recipient.ts: a name is looked up, and one with no address is none", () =>
    Effect.gen(function* () {
      const { recipient } = yield* guide;
      const names = Recorded.replay(recorded("address", "address-no-record", "address-offchain"));
      const found = yield* Effect.forEach(
        ["vitalik.eth", "dao.eth", "jesse.base.eth"],
        recipient,
      ).pipe(Effect.provide(names.layer));
      assert.deepStrictEqual(found, [
        Option.some(VITALIK),
        Option.none(),
        Option.some(Address.makeUnsafe("0x2211d1D0020DAEA8039E46Cf1367962070d77DA9")),
      ]);
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );

  it.effect("recipient.ts: what is neither fails before anything is asked", () =>
    Effect.gen(function* () {
      const { recipient } = yield* guide;
      const failures = yield* Effect.forEach(["vitalik .eth", "0xd8dA6BF2"], (typed) =>
        Effect.flip(recipient(typed)),
      ).pipe(Effect.provide(silent.layer));
      assert.deepStrictEqual(
        failures.map((failure) => failure._tag),
        ["EnsError", "AddressError"],
      );
    }),
  );

  it.effect("profile.ts: the name and what it says, or the address", () =>
    Effect.gen(function* () {
      const { profile } = yield* guide;
      const none = Effect.succeedNone;
      const Names = Layer.succeed(Ens.Ens)({
        address: () => none,
        name: (account) =>
          Effect.succeed(Option.some("alice.eth").pipe(Option.filter(() => account === VITALIK))),
        text: () => none,
        avatar: () => Effect.succeedSome("https://alice.example/me.png"),
        resolver: () => none,
        canWrite: () => Effect.succeed(false),
      });
      const dead = Address.makeUnsafe("0x000000000000000000000000000000000000dEaD");
      const shown = yield* Effect.forEach([VITALIK, dead], profile).pipe(Effect.provide(Names));
      assert.deepStrictEqual(shown, [
        { label: "alice.eth", avatar: "https://alice.example/me.png", url: undefined },
        { label: "0x000000000000000000000000000000000000dEaD" },
      ] as never);
    }),
  );

  it.effect("main.ts: the app reads its chain, and the names read theirs", () =>
    Effect.gen(function* () {
      const { recipient } = yield* guide;
      const names = Recorded.replay(recorded("address"));
      // The node of the app: it says a balance, and fails the test when asked anything else.
      const base = MockHttp.make((body) =>
        body.method === "eth_getBalance"
          ? Effect.succeed(MockHttp.json(MockHttp.result(body, "0x2a")))
          : Effect.die(`the node of the app was asked ${body.method}`),
      );
      const Base = alone(Transport.http("https://base.test")).pipe(Layer.provide(base.layer));
      const wei = yield* Effect.gen(function* () {
        const found = yield* recipient("vitalik.eth");
        return yield* Eth.getBalance(Option.getOrThrow(found), "latest"); // on the chain of the app
      }).pipe(Effect.provide(Layer.merge(Base, names.layer)));
      assert.strictEqual(wei, 42n);
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );
});
