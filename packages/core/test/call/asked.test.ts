import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Result, Schema } from "effect";
import { encodeErrorResult } from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Err,
  Fn,
  type Hex,
  Revert,
  RpcError,
  type Transport,
} from "../../src/index.ts";
import { InsufficientBalance, Token } from "../contract/definitions.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as FakeReader from "./fakeReader.ts";

const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const OTHER = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512" as Address.Address;
const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;

const revert = (data: Hex.Hex) =>
  Effect.fail(
    new Revert.Unknown({
      selector: data.length < 10 ? "0x" : (data.slice(0, 10) as Hex.Hex),
      data,
    }),
  );
const insufficient = encodeErrorResult({
  abi: CompiledToken.abi,
  errorName: "ERC20InsufficientBalance",
  args: [alice, 0n, 1n],
});

/** What a read fails with, on a reader where every call reverts with `data`. */
const failed = <A, E>(
  read: Effect.Effect<A, E, Call.Reader | Transport.Transport>,
  data: Hex.Hex = "0x",
) => Effect.flip(FakeReader.make(() => revert(data)).provide(read));

describe("a read that fails says which read it was", () => {
  it.effect("in its message, for a plain revert and for an error the contract declares", () =>
    Effect.gen(function* () {
      const plain = yield* failed(Erc20(TOKEN).symbol());
      assert.strictEqual(plain.message, `symbol() at ${TOKEN} reverted without data`);
      const declared = yield* failed(Token(TOKEN).balanceOf(alice), insufficient);
      assert.instanceOf(declared, InsufficientBalance);
      assert.strictEqual(
        declared.message,
        `balanceOf(${alice}) at ${TOKEN} reverted: ERC20InsufficientBalance(sender: ${alice}, balance: 0, needed: 1)`,
      );
    }),
  );

  it.effect("inside Call.all, each its own, and with mode result", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(({ to }) =>
        to === OTHER ? revert("0x") : `0x${"0".repeat(64)}`,
      );
      const calls = [Erc20(TOKEN).decimals(), Erc20(OTHER).decimals()] as const;
      const first = yield* Effect.flip(reader.provide(Call.all(calls)));
      assert.strictEqual(first.message, `decimals() at ${OTHER} reverted without data`);
      const both = yield* reader.provide(
        Call.all([Erc20(OTHER).decimals(), Erc20(OTHER).totalSupply()], { mode: "result" }),
      );
      assert.deepStrictEqual(
        both.map((outcome) => outcome._tag === "Failure" && outcome.failure.message),
        [
          `decimals() at ${OTHER} reverted without data`,
          `totalSupply() at ${OTHER} reverted without data`,
        ],
      );
    }),
  );

  it.effect("a revert kept in memory is named by each of its readers", () =>
    Effect.gen(function* () {
      const reader = FakeReader.make(() => revert("0x"));
      const kept = Fn.rules(Erc20.symbol, { cache: { timeToLive: () => "1 minute" } });
      const errors = yield* reader.provide(
        Effect.all([Effect.flip(kept().at(TOKEN)), Effect.flip(kept().at(TOKEN))]),
      );
      assert.lengthOf(reader.requests, 1);
      assert.notStrictEqual(errors[0], errors[1]);
      for (const error of errors) {
        assert.strictEqual(error.message, `symbol() at ${TOKEN} reverted without data`);
      }
    }),
  );

  it.effect("the words of the contract stay as they are, and the stack says the read", () =>
    Effect.gen(function* () {
      const data = encodeErrorResult({
        abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }],
        args: ["paused"],
      });
      const error = yield* failed(Erc20(TOKEN).symbol(), data);
      assert.strictEqual(error.message, "paused");
      assert.strictEqual(error.stack, `RevertReason: paused\n    at symbol() (${TOKEN})`);
      class Refused extends Err.make("Refused", { message: Abi.string }) {}
      const Vault = Contract.extend(Erc20, { Refused });
      const refused = yield* failed(
        Vault(TOKEN).symbol(),
        encodeErrorResult({
          abi: [{ type: "error", name: "Refused", inputs: [{ type: "string" }] }],
          args: ["not today"],
        }),
      );
      assert.strictEqual(refused.message, "not today");
      assert.include(refused.stack, `at symbol() (${TOKEN})`);
    }),
  );

  it.effect("Cause.pretty shows the read, then the lines of the program under Effect.fn", () =>
    Effect.gen(function* () {
      const symbolOf = Effect.fn("symbolOf")(function* (token: Address.Address) {
        return yield* Erc20(token).symbol();
      });
      const exit = yield* Effect.exit(FakeReader.make(() => revert("0x")).provide(symbolOf(TOKEN)));
      const [title, read, called] = Exit.isFailure(exit)
        ? Cause.pretty(exit.cause).split("\n")
        : [];
      assert.strictEqual(title, `RevertUnknown: symbol() at ${TOKEN} reverted without data`);
      assert.strictEqual(read?.trim(), `at symbol() (${TOKEN})`);
      assert.match(called ?? "", /^\s+at symbolOf \(.*asked\.test\.ts:\d+:\d+\)$/);
    }),
  );

  it.effect("a long argument is cut in the message", () =>
    Effect.gen(function* () {
      const Oracle = Contract.make({
        read: Fn.view<[proof: Hex.Hex, id: Hex.Hex]>()("read", {
          inputs: [Abi.bytes, Abi.bytes32],
          output: Abi.uint256,
        }),
      });
      const proof = `0x${"ab".repeat(500)}` as const;
      const id = `0x${"cd".repeat(32)}` as const;
      const error = yield* failed(Oracle(TOKEN).read(proof, id));
      // a hash is whole
      assert.strictEqual(
        error.message,
        `read(${proof.slice(0, 65)}…, ${id}) at ${TOKEN} reverted without data`,
      );
      assert.deepStrictEqual(Option.getOrUndefined(Call.askedOf(error))?.args, [proof, id]);
    }),
  );

  it.effect("raw bytes are named by their selector, and a deployment as one", () =>
    Effect.gen(function* () {
      const messages = yield* Effect.forEach(
        [
          Call.raw({ to: TOKEN, data: "0x95d89b41" }),
          Call.raw({ to: TOKEN, data: "0x" }),
          Call.raw({ data: "0x6080" }),
        ],
        (read) => Effect.map(failed(read), ({ message }) => message),
      );
      assert.deepStrictEqual(messages, [
        `0x95d89b41 at ${TOKEN} reverted without data`,
        `a call without data to ${TOKEN} reverted without data`,
        "a deployment reverted without data",
      ]);
    }),
  );
});

describe("Call.askedOf", () => {
  it.effect("gives the read of a revert, and of an answer or an argument that does not fit", () =>
    Effect.gen(function* () {
      const asked = { to: TOKEN, function: "balanceOf", args: [alice] };
      const reverted = yield* failed(Erc20(TOKEN).balanceOf(alice));
      assert.deepStrictEqual(Call.askedOf(reverted), Option.some(asked));
      const silent = yield* Effect.flip(
        FakeReader.make(() => "0x").provide(Erc20(TOKEN).balanceOf(alice)),
      );
      assert.strictEqual(silent._tag, "AbiError");
      assert.deepStrictEqual(Call.askedOf(silent), Option.some(asked));
      const wrong = "0x12" as Address.Address;
      const refused = yield* failed(Erc20(TOKEN).balanceOf(wrong));
      assert.strictEqual(refused._tag, "AbiError");
      assert.deepStrictEqual(Call.askedOf(refused), Option.some({ ...asked, args: [wrong] }));
    }),
  );

  it.effect("gives none for a failure of the node, and leaves it as it is", () =>
    Effect.gen(function* () {
      const limited = RpcError.fromWire({ code: -32005, message: "rate limited" });
      const { stack } = limited;
      const reader = FakeReader.make(() => Effect.fail(limited));
      const error = yield* Effect.flip(reader.provide(Erc20(TOKEN).symbol()));
      assert.strictEqual(error, limited);
      assert.strictEqual(error.stack, stack);
      assert.deepStrictEqual(Call.askedOf(error), Option.none());
      for (const other of [undefined, null, "text", new Error("mine"), Err.decode([], "0x")]) {
        assert.deepStrictEqual(Call.askedOf(other), Option.none());
      }
    }),
  );

  it.effect("the error of a type of your own is the one it gave, untouched", () =>
    Effect.gen(function* () {
      const mine = Object.freeze({ _tag: "NotListed" as const });
      const Listed = Abi.address.pipe(
        Abi.mapOrFail({
          decode: (_address: Address.Address): Result.Result<string, typeof mine> =>
            Result.fail(mine),
          encode: (_name: string): Result.Result<Address.Address, typeof mine> => Result.fail(mine),
        }),
      );
      const Registry = Contract.make({
        first: Fn.view()("first", { inputs: [], output: Listed }),
      });
      const reader = FakeReader.make(() => `0x${"0".repeat(64)}`);
      const error = yield* Effect.flip(reader.provide(Registry(TOKEN).first()));
      assert.strictEqual<unknown>(error, mine);
      assert.deepStrictEqual(Call.askedOf(error), Option.none());
    }),
  );
});

describe("what the read adds to a failure", () => {
  it.effect("is no field of it: nothing more is listed, written as JSON or crosses the wire", () =>
    Effect.gen(function* () {
      const error = yield* failed(Token(TOKEN).balanceOf(alice), insufficient);
      const fields = { _tag: "ERC20InsufficientBalance", sender: alice, balance: 0n, needed: 1n };
      assert.deepStrictEqual(Object.fromEntries(Object.entries(error)), fields);
      const codec = Schema.toCodecJson(Err.schema(InsufficientBalance));
      const json = Schema.encodeUnknownSync(codec)(error);
      assert.notInclude(JSON.stringify(json), TOKEN);
      const back = Schema.decodeUnknownSync(codec)(json);
      assert.deepStrictEqual(Call.askedOf(back), Option.none());
      assert.strictEqual(
        back.message,
        `ERC20InsufficientBalance(sender: ${alice}, balance: 0, needed: 1)`,
      );
    }),
  );

  it.effect("takes the place of no field of the contract, and of nothing frozen", () =>
    Effect.gen(function* () {
      class Deep extends Err.make("Deep", { stack: Abi.uint256 }) {}
      const Machine = Contract.extend(Erc20, { Deep });
      const deep = yield* failed(
        Machine(TOKEN).symbol(),
        encodeErrorResult({
          abi: [{ type: "error", name: "Deep", inputs: [{ name: "stack", type: "uint256" }] }],
          args: [1024n],
        }),
      );
      assert.instanceOf(deep, Deep);
      assert.strictEqual<unknown>(deep.stack, 1024n);
      assert.strictEqual(deep.message, `symbol() at ${TOKEN} reverted: Deep(stack: 1024)`);
      class Frozen extends Err.make("Frozen", {}) {
        constructor(fields: {}) {
          super(fields);
          Object.freeze(this);
        }
      }
      const Ice = Contract.extend(Erc20, { Frozen });
      const frozen = yield* failed(Ice(TOKEN).symbol(), Frozen.selector);
      assert.instanceOf(frozen, Frozen);
      assert.strictEqual(frozen.message, "Frozen()");
    }),
  );
});

describe("Call.refusals", () => {
  it.effect("are the tags of what a contract refuses: what is left is the node's", () =>
    Effect.gen(function* () {
      const label = Erc20(TOKEN)
        .symbol()
        .pipe(Effect.catchTag(Call.refusals, () => Effect.succeed("?")));
      expectTypeOf<Effect.Error<typeof label>>().toEqualTypeOf<Transport.Error>();
      for (const answer of ["0x", "0xdeadbeef", `0x4e487b71${"11".padStart(64, "0")}`] as const) {
        assert.strictEqual(yield* FakeReader.make(() => revert(answer)).provide(label), "?");
      }
      // no contract there
      assert.strictEqual(yield* FakeReader.make(() => "0x").provide(label), "?");
      const limited = RpcError.fromWire({ code: -32005, message: "rate limited" });
      const down = FakeReader.make(() => Effect.fail(limited));
      assert.strictEqual(yield* Effect.flip(down.provide(label)), limited);
      // a declared error stays until it is named
      const balance = Token(TOKEN)
        .balanceOf(alice)
        .pipe(
          Effect.catchTag([...Call.refusals, "ERC20InsufficientBalance"], () => Effect.succeed(0n)),
        );
      assert.strictEqual(
        yield* FakeReader.make(() => revert(insufficient)).provide(Effect.orDie(balance)),
        0n,
      );
    }),
  );
});
