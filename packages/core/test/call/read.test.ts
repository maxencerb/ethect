import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult, encodeFunctionData, encodeFunctionResult } from "viem";
import {
  type Address,
  Call,
  Contract,
  Erc20,
  type Hex,
  Revert,
  RpcError,
  type Transport,
  TransportError,
} from "../../src/index.ts";
import { failureOf, requestOf, resultOf } from "../../src/call/read.ts";
import { Failed, NonexistentToken, Nft, Probe, Token } from "../contract/definitions.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as FakeReader from "./fakeReader.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const NFT = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512" as Address.Address;

const balanceOf = Token(TOKEN).balanceOf(alice);
const data = encodeFunctionData({
  abi: CompiledToken.abi,
  functionName: "balanceOf",
  args: [alice],
});
const fortyTwo = encodeFunctionResult({
  abi: CompiledToken.abi,
  functionName: "balanceOf",
  result: 42n,
});
const reverted = (data: Hex.Hex) =>
  new Revert.Unknown({ selector: data.slice(0, 10) as Hex.Hex, data });
const revert = (data: Hex.Hex) => Effect.fail(reverted(data));

/** A read option, piped: `Call.block(n)`. */
type Said = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** The one request a read with these options piped on it gives the reader. */
const requested = (...said: ReadonlyArray<Said>) =>
  Effect.gen(function* () {
    const reader = FakeReader.make(() => fortyTwo);
    const read = said.reduce<Effect.Effect<bigint, unknown, Transport.Transport | Call.Reader>>(
      (effect, option) => option(effect),
      balanceOf,
    );
    assert.strictEqual(yield* reader.provide(read), 42n);
    assert.lengthOf(reader.requests, 1);
    return reader.requests[0]!;
  });

/** The one request the same read gives the reader, read with `Call.all` and these options. */
const requestedAll = (options: Call.ReadOptions, ...said: ReadonlyArray<Said>) =>
  Effect.gen(function* () {
    const reader = FakeReader.make(() => fortyTwo);
    const read = said.reduce<
      Effect.Effect<readonly [bigint], unknown, Transport.Transport | Call.Reader>
    >((effect, option) => option(effect), Call.all([balanceOf], options));
    assert.deepStrictEqual(yield* reader.provide(read), [42n]);
    assert.lengthOf(reader.requests, 1);
    return reader.requests[0]!;
  });

describe("a read: the request it builds", () => {
  it.effect("is the call encoded, at the latest block, free to join a batch", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* requested(), {
        to: TOKEN,
        data,
        block: "latest",
        batch: true,
      });
      assert.deepStrictEqual(yield* requestedAll({}), yield* requested());
    }),
  );

  it.effect("is at the block piped on it", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* requested(Call.block(19_000_000n))).block, 19_000_000n);
      assert.strictEqual((yield* requested(Call.block("finalized"))).block, "finalized");
      const hash = `0x${"ab".repeat(32)}` as const;
      const byHash = yield* requested(Call.block({ blockHash: hash }));
      assert.deepStrictEqual(byHash, { to: TOKEN, data, block: { blockHash: hash }, batch: true });
    }),
  );

  it.effect("is out of a batch with a sender, a gas limit or an override, and carries it", () =>
    Effect.gen(function* () {
      const base = { to: TOKEN, data, block: "latest", batch: false } as const;
      assert.deepStrictEqual(yield* requested(Call.from(bob)), { ...base, from: bob });
      assert.deepStrictEqual(yield* requested(Call.gas(100_000n)), { ...base, gas: 100_000n });
      const stateOverride = { [TOKEN]: { balance: 1n } };
      assert.deepStrictEqual(yield* requested(Call.stateOverride(stateOverride)), {
        ...base,
        stateOverride,
      });
      const blockOverride = { number: 5n };
      assert.deepStrictEqual(yield* requested(Call.blockOverride(blockOverride)), {
        ...base,
        blockOverride,
      });
      assert.deepStrictEqual(
        yield* requested(
          Call.block(7n),
          Call.from(bob),
          Call.gas(1n),
          Call.stateOverride(stateOverride),
          Call.blockOverride(blockOverride),
        ),
        { ...base, block: 7n, from: bob, gas: 1n, stateOverride, blockOverride },
      );
    }),
  );

  it.effect("is out of a batch when Call.unbatched is piped on it, and only then", () =>
    Effect.gen(function* () {
      assert.isFalse((yield* requested(Call.unbatched)).batch);
      // the key `batch` of Call.all wins over what is piped
      assert.isTrue((yield* requestedAll({ batch: true }, Call.unbatched)).batch);
      // asked to join one, a read with a sender is still a call of its own
      assert.isFalse((yield* requestedAll({ batch: true, from: bob })).batch);
      // an option left undefined is not set: the request does not have it
      const loose = [Call.from(undefined as never), Call.gas(undefined as never)];
      assert.deepStrictEqual(yield* requested(...loose), yield* requested());
      const looseAll = { from: undefined, gas: undefined } as never as Call.ReadOptions;
      assert.deepStrictEqual(yield* requestedAll(looseAll), yield* requested());
    }),
  );

  it.effect("is at the block of Call.block piped around it, unless the read says another", () =>
    Effect.gen(function* () {
      const pinned = yield* requested().pipe(Call.block(19_000_000n));
      assert.deepStrictEqual(pinned, { to: TOKEN, data, block: 19_000_000n, batch: true });
      const own = yield* requested(Call.block("safe")).pipe(Call.block(19_000_000n));
      assert.strictEqual(own.block, "safe");
      // the key `block` of Call.all says another too, and wins
      const given = yield* requestedAll({ block: "safe" }).pipe(Call.block(19_000_000n));
      assert.strictEqual(given.block, "safe");
      // the nearest one is the one that counts, and outside of it nothing is pinned
      const nested = yield* requested().pipe(Call.block(2n), Call.block(1n));
      assert.strictEqual(nested.block, 2n);
      assert.strictEqual((yield* requested()).block, "latest");
    }),
  );

  it.effect("is the same whichever definition made the data, and for the raw bytes of it", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => fortyTwo);
      assert.strictEqual(yield* reader.provide(balanceOf), 42n);
      const standard = Erc20.balanceOf(alice).at(TOKEN);
      assert.strictEqual(yield* reader.provide(standard), 42n);
      // raw bytes are not decoded: they give what came back
      const raw = Call.raw({ to: TOKEN, data });
      expectTypeOf(raw).toEqualTypeOf<Call.RawRead>();
      expectTypeOf(raw).toExtend<
        Effect.Effect<Hex.Hex, Call.Error, Transport.Transport | Call.Reader>
      >();
      assert.strictEqual(yield* reader.provide(raw), fortyTwo);
      assert.deepStrictEqual(
        reader.requests,
        Array.from({ length: 3 }, () => ({ to: TOKEN, data, block: "latest", batch: true })),
      );
    }),
  );

  it.effect("says which state of the chain a call reads, when the call says it", () =>
    Effect.gen(function* () {
      const reads: Call.State["reads"] = {
        plain: () => Effect.succeed("0x"),
        beside: () => Effect.succeed([]),
        overridden: () => Effect.die("no override"),
      };
      const state: Call.State = { _tag: "Balance", account: alice, reads };
      const ofState = { to: balanceOf.to, data: balanceOf.data, state };
      const request = yield* requestOf(ofState, { block: 5n });
      assert.deepStrictEqual(request, { to: TOKEN, data, block: 5n, batch: true, state });
    }),
  );
});

describe("a read run as an effect: what it gives", () => {
  it.effect("decodes what the function returns", () =>
    Effect.gen(function* () {
      const who = encodeFunctionResult({
        abi: CompiledProbe.abi,
        functionName: "who",
        result: [alice, bob],
      });
      const reader = FakeReader.make(() => who);
      assert.deepStrictEqual(yield* reader.provide(Probe(TOKEN).who()), {
        sender: alice,
        origin: bob,
      });
    }),
  );

  it.effect("fails with the error the function declares, which is caught by its tag", () =>
    Effect.gen(function* () {
      const nonexistent = encodeErrorResult({
        abi: CompiledNft.abi,
        errorName: "ERC721NonexistentToken",
        args: [42n],
      });
      const reader = FakeReader.make(() => revert(nonexistent));
      const ownerOf = Nft(NFT).ownerOf(42n);
      const failure = yield* Effect.flip(reader.provide(ownerOf));
      assert.instanceOf(failure, NonexistentToken);
      const owner = yield* reader.provide(
        ownerOf.pipe(
          Effect.catchTag("ERC721NonexistentToken", (error) => Effect.succeed(error.tokenId)),
        ),
      );
      assert.strictEqual(owner, 42n);
      const failed = encodeErrorResult({
        abi: CompiledProbe.abi,
        errorName: "Failed",
        args: [alice, 7n],
      });
      const probe = FakeReader.make(() => revert(failed));
      const reason = yield* Effect.flip(probe.provide(Probe(TOKEN).fail()));
      assert.instanceOf(reason, Failed);
      assert.strictEqual(reason._tag === "Failed" && reason.value, 7n);
    }),
  );

  it.effect("fails with an error its contract declares, from any function of it", () =>
    Effect.gen(function* () {
      const failed = encodeErrorResult({
        abi: CompiledProbe.abi,
        errorName: "Failed",
        args: [alice, 7n],
      });
      const reader = FakeReader.make(() => revert(failed));
      // `value` declares no error of its own: those of the contract are its failures
      const read = Probe(TOKEN).value();
      expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<Failed | Call.Error>();
      assert.instanceOf(yield* Effect.flip(reader.provide(read)), Failed);
      // a standard declares none: the same data is a plain revert of its function
      const standard = Erc20(TOKEN).balanceOf(alice);
      assert.instanceOf(yield* Effect.flip(reader.provide(standard)), Revert.Unknown);
      // and a contract that extends it declares its own
      const Extended = Contract.extend(Erc20, { Failed });
      const extended = Extended(TOKEN).balanceOf(alice);
      expectTypeOf<Effect.Error<typeof extended>>().toEqualTypeOf<Failed | Call.Error>();
      assert.instanceOf(yield* Effect.flip(reader.provide(extended)), Failed);
    }),
  );

  it.effect("fails with a plain revert for data that is no declared error", () =>
    Effect.gen(function* () {
      const message = encodeErrorResult({
        abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }],
        args: ["paused"],
      });
      const which = `balanceOf(${alice}) at ${TOKEN} reverted`;
      const cases = [
        // the words of the contract, as they are
        [message, "RevertReason", "paused"],
        [
          `0x4e487b71${"12".padStart(64, "0")}`,
          "RevertPanic",
          `${which}: Panic 0x12: a division or a modulo by zero`,
        ],
        ["0xdeadbeef", "RevertUnknown", `${which} with data no declared error matches: 0xdeadbeef`],
        ["0x", "RevertUnknown", `${which} without data: there may be no such function there`],
      ] as const;
      for (const [reverted, tag, text] of cases) {
        const reader = FakeReader.make(() => revert(reverted));
        const failure = yield* Effect.flip(reader.provide(balanceOf));
        assert.strictEqual(failure._tag, tag);
        assert.strictEqual(failure.message, text);
      }
    }),
  );

  it.effect("fails with an AbiError when nothing came back: no contract may be there", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => "0x");
      const failure = yield* Effect.flip(reader.provide(balanceOf));
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(
        failure.message,
        `balanceOf: it returned no data: there may be no contract at ${TOKEN}, or the one there does not return what the ABI says`,
      );
      // a function that returns nothing reads nothing: no data is its answer
      assert.isUndefined(yield* reader.provide(Probe(TOKEN).fail()));
    }),
  );

  it.effect("fails with an AbiError before any request, on arguments it cannot encode", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => fortyTwo);
      const failure = yield* Effect.flip(reader.provide(Nft(NFT).ownerOf(-1n)));
      assert.strictEqual(failure._tag, "AbiError");
      assert.lengthOf(reader.requests, 0);
    }),
  );

  it.effect("lets the failures of the node through as they are", () =>
    Effect.gen(function* () {
      const limited = RpcError.fromWire({ code: -32005, message: "rate limited" });
      const down = new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "connection refused",
      });
      for (const error of [limited, down]) {
        const reader = FakeReader.make(() => Effect.fail(error));
        assert.strictEqual(yield* Effect.flip(reader.provide(balanceOf)), error);
      }
    }),
  );
});

describe("the parts of a read", () => {
  it.effect("are what a read is made of, for whoever reads several calls at once", () =>
    Effect.gen(function* () {
      const request = yield* requestOf(balanceOf, { block: 1n });
      assert.deepStrictEqual(request, { to: TOKEN, data, block: 1n, batch: true });
      assert.strictEqual(yield* Effect.fromResult(resultOf(balanceOf, fortyTwo)), 42n);
      const nonexistent = encodeErrorResult({
        abi: CompiledNft.abi,
        errorName: "ERC721NonexistentToken",
        args: [42n],
      });
      assert.instanceOf(
        failureOf({ to: NFT, data: Nft.ownerOf(42n) }, reverted(nonexistent)),
        NonexistentToken,
      );
      assert.instanceOf(failureOf(balanceOf, reverted("0x")), Revert.Unknown);
      // raw bytes are as they are, and what they return is bytes
      const raw: Call.Raw = { to: TOKEN, data: "0xdeadbeef" };
      assert.strictEqual((yield* requestOf(raw)).data, "0xdeadbeef");
      assert.strictEqual(yield* Effect.fromResult(resultOf(raw, "0x1234")), "0x1234");
      assert.instanceOf(failureOf(raw, reverted(nonexistent)), Revert.Unknown);
      // why an offchain lookup has no answer is kept, after the name of the read
      const cause = new TransportError.TransportError({
        message: "The server of the lookup is down",
        reason: { _tag: "HttpStatus", status: 503, body: "" },
      });
      const lookup = new Revert.Unknown({ selector: "0x", data: "0x", cause });
      const failure = failureOf(balanceOf, lookup) as Revert.Unknown;
      assert.strictEqual(failure.cause, cause);
      assert.strictEqual(
        failure.message,
        `balanceOf(${alice}) at ${TOKEN} reverted without data. ${cause.message}`,
      );
      assert.notStrictEqual(failure, lookup);
    }),
  );
});
