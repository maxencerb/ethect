import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Equal, Exit, HashSet, Option, Result, Schema } from "effect";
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
  Tx,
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
      assert.strictEqual(
        plain.message,
        `symbol() at ${TOKEN} reverted without data: there may be no such function there`,
      );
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
      assert.strictEqual(
        first.message,
        `decimals() at ${OTHER} reverted without data: there may be no such function there`,
      );
      const both = yield* reader.provide(
        Call.all([Erc20(OTHER).decimals(), Erc20(OTHER).totalSupply()], { mode: "result" }),
      );
      assert.deepStrictEqual(
        both.map((outcome) => outcome._tag === "Failure" && outcome.failure.message),
        [
          `decimals() at ${OTHER} reverted without data: there may be no such function there`,
          `totalSupply() at ${OTHER} reverted without data: there may be no such function there`,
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
        assert.strictEqual(
          error.message,
          `symbol() at ${TOKEN} reverted without data: there may be no such function there`,
        );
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
      assert.strictEqual(
        title,
        `RevertUnknown: symbol() at ${TOKEN} reverted without data: there may be no such function there`,
      );
      assert.strictEqual(read?.trim(), `at symbol() (${TOKEN})`);
      assert.match(called ?? "", /^\s+at symbolOf \(.*failed\.test\.ts:\d+:\d+\)$/);
    }),
  );

  it.effect("the words of a contract are cut inside a `Tx.Reverted`, and whole in its reason", () =>
    Effect.sync(() => {
      const long = "no ".repeat(400);
      const reason = new Revert.Reason({ message: long });
      const short = `${long.slice(0, 1033)}…`;
      const reverted = new Tx.Reverted({ reason, receipts: [] });
      assert.strictEqual(reverted.message, `A call reverted: ${short}`);
      assert.strictEqual(reverted.reason.message, long);
      // a custom error with a field of that name, and a node that repeats the words
      const Refused = Err.make("Refused", { message: Abi.string });
      const refused = new Tx.Reverted({ reason: new Refused({ message: long }), receipts: [] });
      assert.strictEqual(refused.message, `A call reverted: ${short}`);
      const cause = RpcError.fromWire({ code: 3, message: long });
      const repeated = new Tx.Reverted({
        reason: new Revert.Unknown({ selector: "0x", data: "0x" }),
        receipts: [],
        cause,
      });
      assert.isBelow(repeated.message.length, 1200);
      assert.strictEqual(repeated.cause, cause);
      // several fields are cut one by one, each as it was
      const Two = Err.make("Two", { a: Abi.string, b: Abi.string });
      const two = new Tx.Reverted({ reason: new Two({ a: long, b: "end" }), receipts: [] });
      assert.match(two.message, /…, b: "end"\)$/);
    }),
  );

  it.effect("a long argument is cut in the message", () =>
    Effect.gen(function* () {
      const Oracle = Contract.make({
        read: Fn.view<[proof: Hex.Hex, id: Hex.Hex]>()("read", {
          inputs: [Abi.bytes, Abi.bytes32],
          outputs: Abi.uint256,
        }),
      });
      const proof = `0x${"ab".repeat(500)}` as const;
      const id = `0x${"cd".repeat(32)}` as const;
      const error = yield* failed(Oracle(TOKEN).read(proof, id));
      // a hash is whole
      assert.strictEqual(
        error.message,
        `read(${proof.slice(0, 65)}…, ${id}) at ${TOKEN} reverted without data: there may be no such function there`,
      );
      assert.deepStrictEqual(Option.getOrUndefined(Call.callOf(error))?.args, [proof, id]);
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
        `0x95d89b41 at ${TOKEN} reverted without data: there may be no such function there`,
        `a call without data to ${TOKEN} reverted without data`,
        "a deployment reverted without data: is it the creation bytecode?",
      ]);
      const deployed = yield* failed(Call.raw({ data: "0x6080" }));
      assert.strictEqual(
        deployed.stack,
        "RevertUnknown: a deployment reverted without data: is it the creation bytecode?\n    at a deployment",
      );
    }),
  );
});

describe("Call.callOf", () => {
  it.effect("gives the read of a revert, and of an answer or an argument that does not fit", () =>
    Effect.gen(function* () {
      const asked = { to: TOKEN, function: "balanceOf", args: [alice] };
      const reverted = yield* failed(Erc20(TOKEN).balanceOf(alice));
      assert.deepStrictEqual(Call.callOf(reverted), Option.some(asked));
      const silent = yield* Effect.flip(
        FakeReader.make(() => "0x").provide(Erc20(TOKEN).balanceOf(alice)),
      );
      assert.strictEqual(silent._tag, "AbiError");
      assert.deepStrictEqual(Call.callOf(silent), Option.some(asked));
      const wrong = "0x12" as Address.Address;
      const refused = yield* failed(Erc20(TOKEN).balanceOf(wrong));
      assert.strictEqual(refused._tag, "AbiError");
      assert.deepStrictEqual(Call.callOf(refused), Option.some({ ...asked, args: [wrong] }));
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
      assert.deepStrictEqual(Call.callOf(error), Option.none());
      for (const other of [undefined, null, "text", new Error("mine"), Err.decode([], "0x")]) {
        assert.deepStrictEqual(Call.callOf(other), Option.none());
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
        first: Fn.view("first", { outputs: Listed }),
      });
      const reader = FakeReader.make(() => `0x${"0".repeat(64)}`);
      const error = yield* Effect.flip(reader.provide(Registry(TOKEN).first()));
      assert.strictEqual<unknown>(error, mine);
      assert.deepStrictEqual(Call.callOf(error), Option.none());
    }),
  );

  it.effect("also when it is an AbiError: it takes the name of no read", () =>
    Effect.gen(function* () {
      const mine = new Abi.Error({ reason: { _tag: "InvalidValue" }, message: "not listed" });
      const { stack } = mine;
      const Listed = Abi.address.pipe(
        Abi.mapOrFail({
          decode: (_address: Address.Address): Result.Result<string, Abi.Error> =>
            Result.fail(mine),
          encode: (_name: string): Result.Result<Address.Address, Abi.Error> => Result.fail(mine),
        }),
      );
      const definition = { outputs: Listed } as const;
      const Registry = Contract.make({
        first: Fn.view("first", definition),
        // through a memory too, where the answer is decoded once for every reader
        kept: Fn.rules(Fn.view("kept", definition), { cache: { timeToLive: "1 minute" } }),
        named: Fn.view<[name: string]>()("named", { inputs: [Listed], outputs: Abi.uint256 }),
      });
      const reader = FakeReader.make(() => `0x${"0".repeat(64)}`);
      const reads: ReadonlyArray<
        Effect.Effect<unknown, { readonly stack?: string }, Call.Reader | Transport.Transport>
      > = [Registry(TOKEN).first(), Registry(OTHER).kept(), Registry(TOKEN).named("one")];
      for (const read of reads) {
        const error = yield* Effect.flip(reader.provide(read));
        assert.strictEqual<unknown>(error, mine);
        assert.strictEqual(error.stack, stack);
        assert.deepStrictEqual(Call.callOf(error), Option.none());
      }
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
      assert.deepStrictEqual(Call.callOf(back), Option.none());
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
      class Frozen extends Err.make("Frozen") {
        constructor(fields: {}) {
          super(fields);
          Object.freeze(this);
        }
      }
      const Ice = Contract.extend(Erc20, { Frozen });
      const frozen = yield* failed(Ice(TOKEN).symbol(), Frozen.selector);
      assert.instanceOf(frozen, Frozen);
      assert.strictEqual(frozen.message, `symbol() at ${TOKEN} reverted: Frozen()`);
      assert.strictEqual(Option.getOrUndefined(Call.callOf(frozen))?.to, TOKEN);
    }),
  );

  it.effect("leaves equal what has the message it was made with", () =>
    Effect.gen(function* () {
      const paused = encodeErrorResult({
        abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }],
        args: ["paused"],
      });
      const reasons = [
        yield* failed(Erc20(TOKEN).symbol(), paused),
        yield* failed(Erc20(OTHER).decimals(), paused),
        new Revert.Reason({ message: "paused" }),
      ];
      assert.strictEqual(HashSet.size(HashSet.fromIterable(reasons)), 1);
      assert.deepStrictEqual(reasons[0], reasons[2]);
      const silent = FakeReader.make(() => "0x");
      const answers = yield* Effect.forEach([1, 2], () =>
        Effect.flip(silent.provide(Erc20(TOKEN).symbol())),
      );
      assert.isTrue(Equal.equals(answers[0], answers[1]));
      assert.isTrue(
        Equal.equals(
          answers[0],
          new Abi.Error({ reason: { _tag: "NoData" }, message: answers[0]!.message }),
        ),
      );
    }),
  );

  it.effect("tells apart two reads that failed alike, where the message says the read", () =>
    Effect.gen(function* () {
      const one = yield* failed(Token(TOKEN).balanceOf(alice), insufficient);
      const same = yield* failed(Token(TOKEN).balanceOf(alice), insufficient);
      const other = yield* failed(Token(OTHER).balanceOf(alice), insufficient);
      assert.isTrue(Equal.equals(one, same));
      assert.isFalse(Equal.equals(one, other));
      // a test compares the tag and the fields
      assert.deepStrictEqual(Object.entries(one), Object.entries(other));
    }),
  );

  it.effect("is written when it is read: a failure that is caught writes nothing", () =>
    Effect.gen(function* () {
      let written = 0;
      class Counted extends Err.make("Counted") {
        override get message(): string {
          written++;
          return "counted";
        }
      }
      const Vault = Contract.extend(Erc20, { Counted });
      const error = yield* failed(Vault(TOKEN).symbol(), Counted.selector);
      assert.strictEqual(written, 0);
      assert.strictEqual(error.stack, `Counted: counted\n    at symbol() (${TOKEN})`);
      assert.strictEqual(written, 1);
      // as the stack of any error, it can be replaced, and it crosses to a worker
      assert.strictEqual(structuredClone(error).stack, error.stack);
      error.stack = "mine";
      assert.strictEqual(error.stack, "mine");
    }),
  );

  it.effect("puts no line of a contract or of a user in a log", () =>
    Effect.gen(function* () {
      const frame = "x\n    at transfer(0xdead) (/app/x.ts:1:1)";
      const Names = Contract.make({
        take: Fn.view<[name: string]>()("take", { inputs: [Abi.string], outputs: Abi.uint256 }),
      });
      const error = yield* failed(Names(TOKEN).take(frame));
      assert.strictEqual(
        error.message,
        `take("x<U+000A>    at transfer(0xdead) (/app/x.ts:1:1)") at ${TOKEN} reverted without data: there may be no such function there`,
      );
      assert.lengthOf(Cause.pretty(Cause.fail(error)).split("\n"), 2);
      // the words of the contract stay as they are, and take one line inside a sentence
      const said = encodeErrorResult({
        abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }],
        args: [frame],
      });
      const reason = yield* failed(Erc20(TOKEN).symbol(), said);
      assert.strictEqual(reason.message, frame);
      assert.lengthOf(reason.stack!.split("\n"), 2);
      const reverted = new Tx.Reverted({ reason, receipts: [] });
      assert.strictEqual(
        reverted.message,
        "A call reverted: x<U+000A>    at transfer(0xdead) (/app/x.ts:1:1)",
      );
    }),
  );

  it.effect("cuts a long text between two characters", () =>
    Effect.gen(function* () {
      const Names = Contract.make({
        take: Fn.view<[name: string]>()("take", { inputs: [Abi.string], outputs: Abi.uint256 }),
      });
      for (const before of [62, 63, 64]) {
        const { message } = yield* failed(
          Names(TOKEN).take(`${"a".repeat(before)}${"🦊".repeat(9)}`),
        );
        // half a character does not survive UTF-8
        assert.strictEqual(new TextDecoder().decode(new TextEncoder().encode(message)), message);
        assert.include(message, "…) at");
      }
    }),
  );
});

describe("Call.contractTags", () => {
  it.effect("are the tags of what a contract refuses: what is left is the node's", () =>
    Effect.gen(function* () {
      const label = Erc20(TOKEN)
        .symbol()
        .pipe(Effect.catchTag(Call.contractTags, () => Effect.succeed("?")));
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
          Effect.catchTag([...Call.contractTags, "ERC20InsufficientBalance"], () =>
            Effect.succeed(0n),
          ),
        );
      assert.strictEqual(
        yield* FakeReader.make(() => revert(insufficient)).provide(Effect.orDie(balance)),
        0n,
      );
    }),
  );
});
