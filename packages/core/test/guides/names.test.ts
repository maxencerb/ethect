import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Address, Transport } from "../../src/index.ts";
import { Ens } from "../../src/ens.ts";
import { Eth } from "../../src/rpc.ts";
import * as Recorded from "../ens/recorded.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { alone } from "../harness/transports.ts";

// The programs of `guides/names`, run as the page has them. Only the node and the gateways
// differ: both answer from the lookups recorded on mainnet (`test/fixtures/ens/lookups/`), and
// a request that was not recorded fails the test. Nothing here reaches a network.

/** What a recipient field holds: an address, or a name to look up. */
const recipient = (typed: string) =>
  Effect.matchEffect(Address.make(typed.trim()), {
    // An address is itself: nothing is asked.
    onSuccess: (address) => Effect.succeed({ found: true, address } as const),
    // What is not an address may be a name.
    onFailure: () =>
      Ens.address(typed.trim()).pipe(
        Effect.map(
          Option.match({
            onSome: (address) => ({ found: true, address }) as const,
            // No answer is not a failure: the name is fine, and points nowhere.
            onNone: () => ({ found: false, message: "This name has no address" }) as const,
          }),
        ),
        Effect.catchTag("EnsError", (error) =>
          Effect.succeed({
            found: false,
            message: error.reason._tag === "InvalidName" ? error.message : "Try again later",
          } as const),
        ),
      ),
  });

/** What to show for an account: its name, or its address cut short. */
const label = (account: Address.Address) =>
  Effect.map(Ens.name(account), (name) =>
    Option.getOrElse(name, () => `${account.slice(0, 6)}…${account.slice(-4)}`),
  );

const recordings = Recorded.all();
const recorded = (...files: ReadonlyArray<string>) => {
  const found = files.map((file) => recordings.find((recording) => recording.file === file)!);
  return {
    ...found[0]!,
    calls: found.flatMap((recording) => recording.calls),
    fetches: found.flatMap((recording) => recording.fetches),
  };
};

describe("guides/names", () => {
  it.effect("an address is itself, and nothing is asked", () =>
    Effect.gen(function* () {
      // no request is recorded: any would fail the test
      const names = Recorded.replay({ ...recorded("address"), calls: [], fetches: [] });
      const outcome = yield* recipient(" 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 ").pipe(
        Effect.provide(names.layer),
      );
      assert.deepStrictEqual(outcome, {
        found: true,
        address: "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as Address.Address,
      });
    }),
  );

  it.effect("a name is looked up, as it was typed", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("address", "address-normalised"));
      const [typed, shouted] = yield* Effect.all([
        recipient("vitalik.eth"),
        recipient("Nick.ETH"),
      ]).pipe(Effect.provide(names.layer));
      assert.deepStrictEqual(typed, {
        found: true,
        address: "0xd8da6bf26964af9d7eed9e03e53415d37aa96045" as Address.Address,
      });
      assert.isTrue(shouted.found);
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );

  it.effect("no answer is not a failure: a name nobody took, and one with no address", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("address-no-resolver", "address-no-record"));
      const outcomes = yield* Effect.all([
        recipient("thisnamedoesnotexist-xyz12345.eth"),
        recipient("dao.eth"),
      ]).pipe(Effect.provide(names.layer));
      const none = { found: false, message: "This name has no address" } as const;
      assert.deepStrictEqual(outcomes, [none, none]);
      // and the lookup itself gives none, not a failure
      assert.isTrue(Option.isNone(yield* Ens.address("dao.eth").pipe(Effect.provide(names.layer))));
    }),
  );

  it.effect("what is not a name fails before anything is asked", () =>
    Effect.gen(function* () {
      const names = Recorded.replay({ ...recorded("address"), calls: [], fetches: [] });
      const outcome = yield* recipient("vitalik .eth").pipe(Effect.provide(names.layer));
      assert.isFalse(outcome.found);
      assert.match((outcome as { readonly message: string }).message, /^Not a valid name: /);
    }),
  );

  it.effect("a name kept outside mainnet resolves the same way, through its gateway", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("address-offchain"));
      const outcome = yield* recipient("jesse.base.eth").pipe(Effect.provide(names.layer));
      assert.deepStrictEqual(outcome, {
        found: true,
        address: "0x2211d1d0020daea8039e46cf1367962070d77da9" as Address.Address,
      });
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );

  it.effect("a gateway that is down is a failure: the form says to try again", () =>
    Effect.gen(function* () {
      // The names of a test: a service of its own, whose gateway did not answer.
      const Down = Layer.succeed(Ens.Ens)({
        address: () =>
          Effect.fail(
            new Ens.Error({ reason: { _tag: "Gateway" }, message: "No gateway answered" }),
          ),
        name: () => Effect.succeedNone,
        text: () => Effect.succeedNone,
        avatar: () => Effect.succeedNone,
        resolver: () => Effect.succeedNone,
        canWrite: () => Effect.succeed(false),
      });
      const outcome = yield* recipient("jesse.base.eth").pipe(Effect.provide(Down));
      // it does not say the name has no address: it may well have one
      assert.deepStrictEqual(outcome, { found: false, message: "Try again later" });
    }),
  );

  it.effect("the address on another chain: a chain id, not a coin type", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("address-on-base"));
      const onBase = yield* Ens.address("jesse.base.eth", { chainId: 8453 }).pipe(
        Effect.provide(names.layer),
      );
      assert.isTrue(Option.isSome(onBase));
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );

  it.effect("a transport of its own: the app reads its chain, and the names read mainnet", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("name"));
      // The node of the app: it says a balance, and fails the test when asked anything else.
      const base = MockHttp.make((body) =>
        body.method === "eth_getBalance"
          ? Effect.succeed(MockHttp.json(MockHttp.result(body, "0x2a")))
          : Effect.die(`the node of the app was asked ${body.method}`),
      );
      const Base = alone(Transport.http("https://base.test")).pipe(Layer.provide(base.layer));
      const App = Layer.merge(Base, names.layer);

      const profile = (user: Address.Address) =>
        Effect.gen(function* () {
          const balance = yield* Eth.getBalance(user, "latest"); // asked of the app's chain
          const shown = yield* label(user); // asked of mainnet
          return { balance, shown };
        });

      const vitalik = yield* Address.make("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
      const found = yield* profile(vitalik).pipe(Effect.provide(App));
      assert.deepStrictEqual(found, { balance: 42n, shown: "vitalik.eth" });
      assert.deepStrictEqual(
        base.bodies.map((body) => body.method),
        ["eth_getBalance"],
      );
      assert.deepStrictEqual(names.unasked(), []);
    }),
  );

  it.effect("an account with no name is shown by its address", () =>
    Effect.gen(function* () {
      const names = Recorded.replay(recorded("name-none"));
      const dead = yield* Address.make("0x000000000000000000000000000000000000dEaD");
      assert.strictEqual(yield* label(dead).pipe(Effect.provide(names.layer)), "0x0000…dead");
    }),
  );
});
