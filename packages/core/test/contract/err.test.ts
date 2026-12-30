import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Schema } from "effect";
import { decodeErrorResult, encodeErrorResult } from "viem";
import { Abi, type Address, Erc20, Err, type Hex, Revert } from "../../src/index.ts";
import * as CompiledNft from "../fixtures/contracts/Nft.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import {
  ExceededMaxDeposit,
  InsufficientAllowance,
  InsufficientBalance,
  NonexistentToken,
  Probe,
  Token,
  Vault,
} from "./definitions.ts";
import { fieldsOf } from "./logs.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const VAULT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const TOKEN = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512" as Address.Address;
const word = (value: bigint | number) => value.toString(16).padStart(64, "0");

const insufficient = encodeErrorResult({
  abi: CompiledToken.abi,
  errorName: "ERC20InsufficientBalance",
  args: [alice, 0n, 1n],
});

describe("Err.make", () => {
  it("gives a class whose instances hold the fields, under its name as their tag", () => {
    const error = new InsufficientBalance({ sender: alice, balance: 0n, needed: 1n });
    assert.strictEqual(error._tag, "ERC20InsufficientBalance");
    assert.strictEqual(error.sender, alice);
    assert.strictEqual(error.needed, 1n);
    assert.instanceOf(error, Error);
    assert.instanceOf(error, InsufficientBalance);
    assert.strictEqual(error.name, "ERC20InsufficientBalance");
  });

  it("says what a node knows it by: its signature, and the selector hashed from it", () => {
    assert.strictEqual(
      InsufficientBalance.signature,
      "ERC20InsufficientBalance(address,uint256,uint256)",
    );
    assert.strictEqual(InsufficientBalance.selector, "0xe450d38c");
    assert.strictEqual(insufficient.slice(0, 10), InsufficientBalance.selector);
    class Unauthorized extends Err.make("Unauthorized") {}
    assert.strictEqual(Unauthorized.signature, "Unauthorized()");
    // a class of one's own on top of an error is known by the same
    class Mine extends InsufficientBalance {}
    assert.strictEqual(Mine.selector, InsufficientBalance.selector);
  });

  it("has a message: the error as Solidity writes it, with its values", () => {
    assert.strictEqual(
      new InsufficientBalance({ sender: alice, balance: 0n, needed: 1n }).message,
      `ERC20InsufficientBalance(sender: ${alice}, balance: 0, needed: 1)`,
    );
    class Unauthorized extends Err.make("Unauthorized") {}
    assert.strictEqual(new Unauthorized().message, "Unauthorized()");
    class Rejected extends Err.make("Rejected", {
      order: Abi.struct({ maker: Abi.address, amount: Abi.uint256 }),
      path: Abi.array(Abi.uint24),
    }) {}
    assert.strictEqual(
      new Rejected({ order: { maker: alice, amount: 5n }, path: [100, 500] }).message,
      `Rejected(order: {"amount":"5","maker":"${alice}"}, path: [100,500])`,
    );
  });

  it("takes a field named message as its message", () => {
    class Refused extends Err.make("Refused", { message: Abi.string, code: Abi.uint8 }) {}
    const error = new Refused({ message: "not today", code: 3 });
    assert.strictEqual(error.message, "not today");
    assert.strictEqual(error.code, 3);
    assert.include(Cause.pretty(Cause.fail(error)), "not today");
  });

  it("keeps a field named message that is no text as message_: the message is the error in words", () => {
    // as the routers of Uniswap pass on the error of a command
    class ExecutionFailed extends Err.make("ExecutionFailed", {
      commandIndex: Abi.uint256,
      message: Abi.bytes,
    }) {}
    const inner = InsufficientBalance.selector;
    const error = new ExecutionFailed({ commandIndex: 2n, message_: inner });
    expectTypeOf(error.message).toEqualTypeOf<string>();
    expectTypeOf(error.message_).toEqualTypeOf<Hex.Hex>();
    assert.strictEqual(error.message, `ExecutionFailed(commandIndex: 2, message_: ${inner})`);
    // the node knows it by the types alone: the name it has here is no part of them
    assert.strictEqual(ExecutionFailed.signature, "ExecutionFailed(uint256,bytes)");
    const data = encodeErrorResult({
      abi: [
        {
          type: "error",
          name: "ExecutionFailed",
          inputs: [
            { name: "commandIndex", type: "uint256" },
            { name: "message", type: "bytes" },
          ],
        },
      ],
      args: [2n, inner],
    });
    const decoded = Err.decode([ExecutionFailed], data);
    assert.instanceOf(decoded, ExecutionFailed);
    assert.deepStrictEqual(decoded, error);
    // the same class from the signature, and from a JSON ABI
    const Router = Abi.parse(["error ExecutionFailed(uint256 commandIndex, bytes message)"]);
    expectTypeOf(
      new Router.ExecutionFailed({ commandIndex: 2n, message_: inner }).message_,
    ).toEqualTypeOf<Hex.Hex>();
    const Says = Abi.parse(["error Says(string message)"]);
    assert.strictEqual(new Says.Says({ message: "not today" }).message, "not today");
    // it crosses JSON under the name it has here
    const codec = Schema.toCodecJson(Err.schema(ExecutionFailed));
    const json = Schema.encodeUnknownSync(codec)(error);
    assert.deepStrictEqual(json, {
      _tag: "ExecutionFailed",
      commandIndex: "2",
      message_: inner,
    });
    assert.deepStrictEqual(Schema.decodeUnknownSync(codec)(json), error);
  });

  it.effect("encodes a field named message from where it is kept", () =>
    Effect.gen(function* () {
      class ExecutionFailed extends Err.make("ExecutionFailed", {
        commandIndex: Abi.uint256,
        message: Abi.bytes,
      }) {}
      const inner = "0x08c379a0" as const;
      const error = new ExecutionFailed({ commandIndex: 2n, message_: inner });
      const data = yield* Err.encode(error);
      const same = new ExecutionFailed({ commandIndex: 2n, message_: inner });
      assert.deepStrictEqual(Err.decode([ExecutionFailed], data), same);
      // a text is the message itself, and is encoded as the contract wrote it
      class Refused extends Err.make("Refused", { message: Abi.string }) {}
      const refused = Err.decode([Refused], yield* Err.encode(new Refused({ message: "no" })));
      assert.strictEqual(refused.message, "no");
    }),
  );

  it("keeps every value of an error that has both message and message_", () => {
    class Both extends Err.make("Both", { message: Abi.bytes, message_: Abi.uint256 }) {}
    const { Both: Parsed } = Abi.parse(["error Both(bytes message, uint256 message_)"]);
    const data = encodeErrorResult({
      abi: [
        {
          type: "error",
          name: "Both",
          inputs: [
            { name: "message", type: "bytes" },
            { name: "message_", type: "uint256" },
          ],
        },
      ],
      args: ["0x1234", 7n],
    });
    for (const Class of [Both, Parsed]) {
      const error = Err.decode([Class], data);
      assert.instanceOf(error, Class);
      expectTypeOf(error.message__).toEqualTypeOf<Hex.Hex>();
      expectTypeOf(error.message_).toEqualTypeOf<bigint>();
      assert.deepStrictEqual([error.message__, error.message_], ["0x1234", 7n]);
      assert.strictEqual(error.message, "Both(message__: 0x1234, message_: 7)");
      const codec = Schema.toCodecJson(Err.schema(Class));
      assert.deepStrictEqual(Schema.encodeUnknownSync(codec)(error), {
        _tag: "Both",
        message__: "0x1234",
        message_: "7",
      });
    }
    // the next one that is free, however many are taken
    const All = Err.make("All", {
      message__: Abi.bool,
      message_: Abi.bool,
      message: Abi.bool,
    });
    const all = new All({ message__: true, message_: true, message___: false });
    expectTypeOf(all.message___).toEqualTypeOf<boolean>();
    assert.strictEqual(all.message, "All(message__: true, message_: true, message___: false)");
  });

  it("keeps its tag over a field named _tag, and takes the other names an error has", () => {
    class Odd extends Err.make("Odd", {
      _tag: Abi.string,
      name: Abi.string,
      cause: Abi.uint8,
      stack: Abi.uint8,
    }) {}
    const error = new Odd({ _tag: "mine", name: "odd", cause: 1, stack: 2 } as never) as {
      readonly _tag: unknown;
      readonly name: unknown;
      readonly cause: unknown;
      readonly stack: unknown;
      readonly message: string;
    };
    assert.strictEqual(error._tag, "Odd");
    assert.deepStrictEqual([error.name, error.cause, error.stack], ["odd", 1, 2]);
    assert.strictEqual(error.message, 'Odd(_tag: "Odd", name: "odd", cause: 1, stack: 2)');
  });

  it.effect("is a failure that is caught by its tag", () =>
    Effect.gen(function* () {
      const failing: Effect.Effect<never, InsufficientBalance | ExceededMaxDeposit> = Effect.fail(
        new InsufficientBalance({ sender: alice, balance: 0n, needed: 1n }),
      );
      const needed = yield* failing.pipe(
        Effect.catchTag("ERC20InsufficientBalance", (error) => Effect.succeed(error.needed)),
        Effect.catchTag("ERC4626ExceededMaxDeposit", () => Effect.succeed(0n)),
      );
      assert.strictEqual(needed, 1n);
      // an instance is itself the effect of failing with it
      const yielded = yield* Effect.flip(
        Effect.gen(function* () {
          return yield* new NonexistentToken({ tokenId: 42n });
        }),
      );
      assert.strictEqual(yielded.tokenId, 42n);
    }),
  );
});

describe("Err.decode", () => {
  it("revert data that starts with the selector of a given error is an instance of it", () => {
    const error = Err.decode([InsufficientAllowance, InsufficientBalance], insufficient);
    assert.instanceOf(error, InsufficientBalance);
    assert.deepStrictEqual(fieldsOf(error), {
      _tag: "ERC20InsufficientBalance",
      sender: alice,
      balance: 0n,
      needed: 1n,
    });
  });

  it("reads what viem reads, for every error of the fixtures", () => {
    const cases = [
      [CompiledToken.abi, Token, "ERC20InsufficientAllowance", [alice, 3n, 4n]],
      [CompiledToken.abi, Token, "ERC20InvalidReceiver", [alice]],
      [CompiledVault.abi, Vault, "ERC4626ExceededMaxDeposit", [alice, 500n, 100n]],
      [CompiledNft.abi, { NonexistentToken }, "ERC721NonexistentToken", [42n]],
    ] as const;
    for (const [abi, contract, errorName, args] of cases) {
      const data = encodeErrorResult({ abi, errorName, args } as never);
      const errors = Object.values(contract).filter(Err.isErr);
      const decoded = Err.decode(errors, data) as { readonly _tag: string };
      const expected = decodeErrorResult({ abi, data });
      assert.strictEqual(decoded._tag, expected.errorName);
      const { _tag, ...fields } = fieldsOf(decoded);
      assert.deepStrictEqual(
        Object.values(fields),
        (expected.args as ReadonlyArray<unknown>).map((value) =>
          typeof value === "string" ? value.toLowerCase() : value,
        ),
      );
    }
  });

  it("`Error(string)` is a Revert.Reason, with the message", () => {
    const data = encodeErrorResult({
      abi: [{ type: "error", name: "Error", inputs: [{ type: "string" }] }],
      args: ["ERC20: insufficient balance"],
    });
    assert.isTrue(data.startsWith("0x08c379a0"));
    const error = Err.decode([InsufficientBalance], data);
    assert.instanceOf(error, Revert.Reason);
    assert.strictEqual(error._tag, "RevertReason");
    assert.strictEqual(error.message, "ERC20: insufficient balance");
  });

  it("a Revert.Reason is what the contract wrote, with no command for a terminal in it", () => {
    const reason = (message: string) => {
      const data = Effect.runSync(Err.encode(new Revert.Reason({ message })));
      return Err.decode([], data).message;
    };
    const words = "été 日本 👩‍🚀\n\tpaid: 5 $";
    assert.strictEqual(reason(words), words);
    const [escape, back, around] = [0x1b, 0x0d, 0x202e].map((code) => String.fromCodePoint(code));
    assert.strictEqual(
      reason(`${escape}[2J${back}Paid ${around}5`),
      "<U+001B>[2J<U+000D>Paid <U+202E>5",
    );
  });

  it("`Panic(uint256)` is a Revert.Panic, with the code", () => {
    const error = Err.decode([], `0x4e487b71${word(0x11)}`);
    assert.instanceOf(error, Revert.Panic);
    assert.strictEqual(error.code, 0x11);
    assert.strictEqual(
      error.message,
      "Panic 0x11: an arithmetic operation overflowed or underflowed",
    );
  });

  it("anything else is a Revert.Unknown, with the selector and the data", () => {
    const error = Err.decode([InsufficientAllowance], insufficient);
    assert.instanceOf(error, Revert.Unknown);
    assert.strictEqual(error.selector, "0xe450d38c");
    assert.strictEqual(error.data, insufficient);
  });

  // Rainbow upgrades an account to Uniswap's Calibur, which reverts a batch with `CallFailed(bytes)`:
  // the error of the call is inside. `Tx.wait` opens it, for it knows what the account was called
  // with. `Err.decode` has the bytes alone, which any contract may give. To be made an `it` the day
  // it opens them too.
  it.fails("the error of a call that Rainbow's account wraps is read", () => {
    const wrapped = encodeErrorResult({
      abi: [
        { type: "error", name: "CallFailed", inputs: [{ name: "reason", type: "bytes" }] },
      ] as const,
      args: [insufficient],
    });
    assert.strictEqual(wrapped.slice(0, 10), "0xa5fa8d2b");
    assert.instanceOf(Err.decode([InsufficientBalance], wrapped), InsufficientBalance);
  });

  it("nothing is a Revert.Unknown, and so is data shorter than a selector", () => {
    for (const data of ["0x", "0x08c379"] as const) {
      const error = Err.decode([InsufficientBalance], data);
      assert.instanceOf(error, Revert.Unknown);
      assert.strictEqual(error.selector, "0x");
      assert.strictEqual(error.data, data);
    }
    assert.strictEqual(Err.decode([], "0x").message, "Reverted without data");
  });

  it("data that starts with a selector and does not decode is a Revert.Unknown", () => {
    const cut = insufficient.slice(0, 80) as Hex.Hex;
    const cases: ReadonlyArray<Hex.Hex> = [
      cut, // a custom error with a word missing
      "0x08c379a0", // Error(string) with no string
      `0x08c379a0${word(64)}`, // Error(string) whose string is past the end
      `0x4e487b71`, // Panic(uint256) with no code
      `0x4e487b71${word(2n ** 200n)}`, // a code no number holds
    ];
    for (const data of cases) {
      const error = Err.decode([InsufficientBalance], data);
      assert.instanceOf(error, Revert.Unknown, data);
      assert.strictEqual(error.selector, data.slice(0, 10));
      assert.strictEqual(error.data, data);
    }
  });

  it("never throws: on what is not hex, on a class that is no error, on an error that is none", () => {
    const notHex = Err.decode([InsufficientBalance], "0xnot hex" as Hex.Hex);
    assert.instanceOf(notHex, Revert.Unknown);
    assert.strictEqual(notHex.selector, "0x");
    class Plain {}
    assert.instanceOf(
      Err.decode([Plain, Date, InsufficientBalance], insufficient),
      InsufficientBalance,
    );
    // an error whose field is no Solidity type has a selector, and decodes nothing
    class Broken extends Err.make("Broken", { text: Schema.String as never as Abi.Type<string> }) {}
    const broken = Err.decode([Broken], "0x12345678");
    assert.instanceOf(broken, Revert.Unknown);
    // an uppercase selector is the same selector
    const upper = `0x${insufficient.slice(2).toUpperCase()}` as Hex.Hex;
    assert.instanceOf(Err.decode([InsufficientBalance], upper), InsufficientBalance);
  });

  it("gives the first of two errors that have the selector", () => {
    class Twin extends Err.make("ERC20InsufficientBalance", {
      account: Abi.address,
      has: Abi.uint256,
      wants: Abi.uint256,
    }) {}
    assert.instanceOf(Err.decode([Twin, InsufficientBalance], insufficient), Twin);
    assert.instanceOf(Err.decode([InsufficientBalance, Twin], insufficient), InsufficientBalance);
  });
});

describe("Err.of", () => {
  it("gives the errors the functions of the calls declare, each once", () => {
    const calls = [
      { to: TOKEN, data: Token.approve(VAULT, 1n) },
      { to: VAULT, data: Vault.deposit(1n, alice) },
      { to: TOKEN, data: Token.transfer(alice, 1n) },
    ];
    const errors = Err.of(calls);
    // those of the token, then those the vault adds to them
    const declared = [...Object.values(Token), ...Object.values(Vault)].filter(Err.isErr);
    assert.deepStrictEqual<ReadonlyArray<unknown>>(
      errors,
      declared.filter((error, index, all) => all.indexOf(error) === index),
    );
    assert.strictEqual(new Set(errors).size, errors.length);
  });

  it("gives none for a raw call, and for a function that declares none", () => {
    assert.deepStrictEqual(Err.of([{ to: VAULT, value: 1n }]), []);
    assert.deepStrictEqual(Err.of([{ to: VAULT, data: "0x12345678" }]), []);
    assert.deepStrictEqual(Err.of([{ to: VAULT, data: Erc20.balanceOf(alice) }]), []);
    // a function of a contract declares the errors of the contract
    assert.deepStrictEqual(Err.of([{ to: VAULT, data: Probe.set(1n) }]), [Probe.Failed]);
    assert.deepStrictEqual(Err.of([]), []);
  });

  it("gives what Err.decode takes, to read a revert of one of the calls", () => {
    const errors = Err.of([{ to: VAULT, data: Vault.deposit(1n, alice) }]);
    const data = encodeErrorResult({
      abi: CompiledVault.abi,
      errorName: "ERC4626ExceededMaxDeposit",
      args: [alice, 500n, 100n],
    });
    const error = Err.decode(errors, data);
    assert.instanceOf(error, ExceededMaxDeposit);
    assert.strictEqual(error._tag === "ERC4626ExceededMaxDeposit" && error.max, 100n);
  });
});

describe("what a contract gave, in a message", () => {
  const LONG = `0xdeadbeef${"ab".repeat(100_000)}` as Hex.Hex;

  it("is cut when it is long, and whole in the error", () => {
    const unknown = Err.decode([], LONG);
    assert.instanceOf(unknown, Revert.Unknown);
    assert.strictEqual(unknown.data, LONG);
    assert.strictEqual(
      unknown.message,
      `Reverted with data no declared error matches: ${LONG.slice(0, 1033)}…`,
    );
    const Failed = Err.make("CallFailed", { index: Abi.uint256, reason: Abi.bytes });
    const failed = new Failed({ index: 2n, reason: LONG });
    assert.strictEqual(failed.reason, LONG);
    assert.strictEqual(failed.message, `CallFailed(index: 2, reason: ${LONG.slice(0, 1033)}…)`);
  });

  it("is whole up to sixteen words", () => {
    const data = `0xdeadbeef${"ab".repeat(512)}` as Hex.Hex;
    assert.isTrue(Err.decode([], data).message.endsWith(` ${data}`));
  });
});
