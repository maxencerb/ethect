import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  decodeFunctionData,
  encodeFunctionData,
  encodeFunctionResult,
  parseAbi,
  toFunctionSelector,
} from "viem";
import { Abi, type Address, Call, Erc20, Erc721, Fn, type Hex, type _ } from "../../src/index.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as CompiledVault from "../fixtures/contracts/Vault.ts";
import { ExceededMaxDeposit, Probe, Token, Vault } from "./definitions.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const VAULT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const word = (value: bigint | string) =>
  (typeof value === "bigint" ? value.toString(16) : value.slice(2)).padStart(64, "0");

// A function with a struct, a list and bytes among what it takes, and two values in what it returns.
const MarketParams = Abi.struct({
  loanToken: Abi.address,
  oracle: Abi.address,
  lltv: Abi.uint256,
});
class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {}
const supply = Fn.nonpayable<[market: _, assets: _, receivers: _, data: _]>()("supply", {
  inputs: [MarketParams, Abi.uint256, Abi.array(Abi.address), Abi.bytes],
  outputs: { assetsSupplied: Abi.uint256, sharesSupplied: Abi.uint256 },
});
const position = Fn.view<[id: _, user: _]>()("position", {
  inputs: [Abi.bytes32, Abi.address],
  outputs: Position,
});
const morpho = parseAbi([
  "struct MarketParams { address loanToken; address oracle; uint256 lltv; }",
  "struct Position { uint256 supplyShares; uint128 collateral; }",
  "function supply(MarketParams market, uint256 assets, address[] receivers, bytes data) returns (uint256 assetsSupplied, uint256 sharesSupplied)",
  "function position(bytes32 id, address user) view returns (Position)",
]);
const market = { loanToken: alice, oracle: bob, lltv: 860000000000000000n };

describe("a function", () => {
  it("has its name, the signature its types give, and the selector viem hashes from it", () => {
    assert.strictEqual(Vault.deposit.name, "deposit");
    assert.strictEqual(Vault.deposit.signature, "deposit(uint256,address)");
    assert.strictEqual(Vault.deposit.selector, "0x6e553f65");
    assert.strictEqual(Vault.deposit.mutability, "nonpayable");
    assert.strictEqual(
      supply.signature,
      "supply((address,address,uint256),uint256,address[],bytes)",
    );
    assert.strictEqual(supply.selector, toFunctionSelector(morpho[0]));
    assert.strictEqual(position.selector, toFunctionSelector(morpho[1]));
  });

  it("is defined with its name alone when it takes and returns nothing", () => {
    const deposit = Fn.payable("deposit");
    assert.strictEqual(deposit.signature, "deposit()");
    assert.strictEqual(deposit.selector, toFunctionSelector("function deposit()"));
    assert.strictEqual(deposit.mutability, "payable");
    assert.strictEqual(deposit.length, 0);
    const named = Fn.payable();
    assert.strictEqual(named("deposit").signature, "deposit()");
  });

  it.effect("is the same with the names of its inputs and without", () =>
    Effect.gen(function* () {
      const named = Fn.view<[owner: _]>()("balanceOf", {
        inputs: [Abi.address],
        outputs: Abi.uint256,
      });
      const plain = Fn.view("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 });
      assert.strictEqual(plain.signature, named.signature);
      assert.strictEqual(yield* Fn.encodeCall(plain(alice)), yield* Fn.encodeCall(named(alice)));
      assert.strictEqual(yield* Fn.decodeOutput(plain, `0x${word(7n)}`), 7n);
    }),
  );

  it("is a JS function whose own name is its name, and whose length is the number of its inputs", () => {
    assert.strictEqual(typeof Erc20.transfer, "function");
    assert.strictEqual(Erc20.transfer.name, "transfer");
    assert.strictEqual(Erc20.transfer.length, 2);
    assert.strictEqual(Erc20.totalSupply.length, 0);
    // one defined by hand, one parsed, one a contract made again with its errors: the same
    const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
      inputs: [Abi.address],
      outputs: Abi.uint256,
    });
    assert.deepStrictEqual([balanceOf.name, balanceOf.length], ["balanceOf", 1]);
    const parsed = Abi.parse(["function transferFrom(address from, address to, uint256 value)"]);
    assert.deepStrictEqual(
      [parsed.transferFrom.name, parsed.transferFrom.length],
      ["transferFrom", 3],
    );
    assert.deepStrictEqual([supply.name, supply.length], ["supply", 4]);
    assert.deepStrictEqual([Vault.withdraw.name, Vault.withdraw.length], ["withdraw", 3]);
    // its own, and not written over
    const name = Object.getOwnPropertyDescriptor(Erc20.transfer, "name");
    assert.deepInclude(name, { value: "transfer", writable: false });
    // a name that several functions share is a function of that name too
    assert.strictEqual(Erc721.safeTransferFrom.name, "safeTransferFrom");
  });

  it("called, gives its data: the function and the arguments, and encodes nothing", () => {
    const data = Vault.deposit(100n, alice);
    assert.strictEqual(data.fn, Vault.deposit);
    assert.strictEqual(data.fn.signature, "deposit(uint256,address)");
    assert.deepStrictEqual(data.args, [100n, alice]);
    assert.deepStrictEqual(Object.keys(data), ["fn", "args"]);
    // arguments no encoding accepts still give data: only encoding it fails
    const wrong = (Vault.deposit as (...args: Array<unknown>) => Fn.Data<bigint, unknown>)(
      "all of it",
    );
    assert.deepStrictEqual(wrong.args, ["all of it"]);
  });

  it("gives data, whatever it does to the chain: no effect, no address, no value, and `at` to put it at one", () => {
    const data = Erc20.balanceOf(alice);
    assert.strictEqual(data.fn, Erc20.balanceOf);
    assert.deepStrictEqual(data.args, [alice]);
    // `at` is not its own: every data has it from the one prototype they share
    assert.isFalse(Object.hasOwn(data, "at"));
    assert.strictEqual(Object.getPrototypeOf(data), Object.getPrototypeOf(Vault.totalAssets()));
    const call = data.at(VAULT);
    assert.strictEqual(call.to, VAULT);
    assert.strictEqual(call.data, data);
    assert.isFalse(Symbol.iterator in data);
    assert.isFalse(Effect.isEffect(data));
    for (const one of [
      Vault.totalAssets(),
      Fn.pure("version")(),
      Vault.deposit(1n, alice),
      Probe.pay(),
    ]) {
      assert.isFalse(Effect.isEffect(one));
      assert.deepStrictEqual(Object.keys(one), ["fn", "args"]);
    }
  });

  it.effect("takes no value when it is payable: the value is the call's", () =>
    Effect.gen(function* () {
      const wrap = Fn.payable<[to: _]>()("wrap", { inputs: [Abi.address] });
      assert.deepStrictEqual(wrap(alice).args, [alice]);
      const sent = yield* Call.encode({ to: VAULT, data: wrap(alice), value: 5n });
      assert.strictEqual(sent.value, 5n);
      assert.strictEqual(sent.data, yield* Fn.encodeCall(wrap(alice)));
      assert.strictEqual((yield* Call.encode({ to: VAULT, data: wrap(alice) })).value, 0n);
      assert.strictEqual(
        (yield* Call.encode({ to: VAULT, data: Probe.pay(), value: 1n })).value,
        1n,
      );
      // a `{ value }` after the arguments is an argument, not a payment: encoding it fails
      const paid = (wrap as (...args: Array<unknown>) => Fn.Data<void>)(alice, { value: 5n });
      assert.deepStrictEqual(paid.args, [alice, { value: 5n }]);
      const failure = yield* Effect.flip(Fn.encodeCall(paid));
      assert.strictEqual(failure.message, "wrap: (address) takes 1 value, not 2");
    }),
  );
});

describe("Fn.encodeCall", () => {
  it.effect("gives the selector, then the arguments in words", () =>
    Effect.gen(function* () {
      assert.strictEqual(Erc20.transfer.selector, "0xa9059cbb");
      assert.strictEqual(
        yield* Fn.encodeCall(Erc20.transfer(bob, 10n)),
        `0xa9059cbb${word(bob)}${word(10n)}`,
      );
      assert.strictEqual(yield* Fn.encodeCall(Erc20.totalSupply()), "0x18160ddd");
    }),
  );

  it.effect("gives the calldata viem gives, from the compiled ABI", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* Fn.encodeCall(Token.transfer(bob, 10n)),
        encodeFunctionData({ abi: CompiledToken.abi, functionName: "transfer", args: [bob, 10n] }),
      );
      assert.strictEqual(
        yield* Fn.encodeCall(Vault.deposit(100n, alice)),
        encodeFunctionData({
          abi: CompiledVault.abi,
          functionName: "deposit",
          args: [100n, alice],
        }),
      );
      assert.strictEqual(
        yield* Fn.encodeCall(Token.totalSupply()),
        encodeFunctionData({ abi: CompiledToken.abi, functionName: "totalSupply" }),
      );
      const hash = `0x${"ab".repeat(32)}` as const;
      assert.strictEqual(
        yield* Fn.encodeCall(Probe.signed(hash, "0x1234")),
        encodeFunctionData({
          abi: CompiledProbe.abi,
          functionName: "signed",
          args: [hash, "0x1234"],
        }),
      );
    }),
  );

  it.effect("encodes a struct, a list and bytes as viem does, and viem reads them back", () =>
    Effect.gen(function* () {
      const data = yield* Fn.encodeCall(supply(market, 100n, [alice, bob], "0xdeadbeef"));
      const args = [market, 100n, [alice, bob], "0xdeadbeef"] as const;
      assert.strictEqual(data, encodeFunctionData({ abi: morpho, functionName: "supply", args }));
      assert.strictEqual(decodeFunctionData({ abi: morpho, data }).functionName, "supply");
    }),
  );

  it.effect("is the data Call.encode gives for a call of the function", () =>
    Effect.gen(function* () {
      const encoded = yield* Call.encode({ to: VAULT, data: Vault.deposit(100n, alice) });
      assert.deepStrictEqual(encoded, {
        to: VAULT,
        data: yield* Fn.encodeCall(Vault.deposit(100n, alice)),
        value: 0n,
      });
    }),
  );

  it("needs no service: it runs as it is", () => {
    assert.strictEqual(
      Effect.runSync(Fn.encodeCall(Erc20.transfer(bob, 10n))),
      `0xa9059cbb${word(bob)}${word(10n)}`,
    );
    assert.strictEqual(Effect.runSync(Fn.decodeOutput(Erc20.balanceOf, `0x${word(42n)}`)), 42n);
  });

  it.effect("fails with an AbiError that names the function, the value and why", () =>
    Effect.gen(function* () {
      const tooMuch = yield* Effect.flip(Fn.encodeCall(Vault.deposit(2n ** 256n, alice)));
      assert.strictEqual(tooMuch._tag, "AbiError");
      assert.match(
        tooMuch.message,
        /^deposit: Cannot encode uint256, the first of \(uint256,address\)/,
      );
      const deposit = Vault.deposit as (...args: Array<unknown>) => Fn.Data<bigint, unknown>;
      const tooFew = yield* Effect.flip(Fn.encodeCall(deposit(100n)));
      assert.strictEqual(tooFew._tag, "AbiError");
      assert.strictEqual(tooFew.message, "deposit: (uint256,address) takes 2 values, not 1");
    }),
  );
});

describe("Fn.decodeOutput", () => {
  it.effect("reads one value, as viem wrote it", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: CompiledToken.abi,
        functionName: "balanceOf",
        result: 42n,
      });
      assert.strictEqual(yield* Fn.decodeOutput(Token.balanceOf, data), 42n);
      assert.strictEqual(yield* Fn.decodeOutput(Erc20.balanceOf, data), 42n);
      const name = encodeFunctionResult({
        abi: CompiledToken.abi,
        functionName: "name",
        result: "Test Token",
      });
      assert.strictEqual(yield* Fn.decodeOutput(Token.name, name), "Test Token");
    }),
  );

  it.effect("reads several values by name", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: CompiledProbe.abi,
        functionName: "who",
        result: [alice, bob],
      });
      assert.deepStrictEqual(yield* Fn.decodeOutput(Probe.who, data), {
        sender: alice,
        origin: bob,
      });
      // a dynamic value among them: they are several values, not one tuple
      const poked = encodeFunctionResult({
        abi: CompiledProbe.abi,
        functionName: "poke",
        result: [true, "0xdeadbeef"],
      });
      assert.deepStrictEqual(yield* Fn.decodeOutput(Probe.poke, poked), {
        ok: true,
        answer: "0xdeadbeef",
      });
    }),
  );

  it.effect("reads what `outputs` says: a value, values by name, or a list", () =>
    Effect.gen(function* () {
      const [one, ...both] = [word(7n), word(7n), word(1n)];
      const read = <A, F>(outputs: Fn.Fn<string, [], A, any, "view", F>, words: Array<string>) =>
        Fn.decodeOutput(outputs, `0x${words.join("")}`);
      assert.strictEqual(yield* read(Fn.view("f", { outputs: Abi.uint256 }), [one!]), 7n);
      const named = Fn.view("f", { outputs: { a: Abi.uint256, b: Abi.bool } });
      assert.deepStrictEqual(yield* read(named, both), { a: 7n, b: true });
      const listed = Fn.view("f", { outputs: [Abi.uint256, Abi.bool] });
      assert.deepStrictEqual(yield* read(listed, both), [7n, true]);
      // a list of one is a list
      assert.deepStrictEqual(yield* read(Fn.view("f", { outputs: [Abi.uint256] }), [one!]), [7n]);
      // and with nothing in them, nothing comes back
      assert.isUndefined(yield* read(Fn.view("f", { outputs: [] }), both));
      assert.isUndefined(yield* read(Fn.view("f", { outputs: {} }), both));
      assert.isUndefined(yield* read(Fn.view("f", { outputs: undefined }), both));
    }),
  );

  it.effect("reads a list as viem writes it, and writes it the same", () =>
    Effect.gen(function* () {
      const listed = Fn.view("f", { outputs: [Abi.string, Abi.array(Abi.uint8)] });
      const values = ["a name", [1, 2, 3]] as const;
      const data = encodeFunctionResult({
        abi: parseAbi(["function f() view returns (string, uint8[])"]),
        result: values,
      });
      const decoded = yield* Fn.decodeOutput(listed, data);
      assert.strictEqual(decoded[0], values[0]);
      assert.deepStrictEqual(decoded[1].map(Number), [...values[1]]);
      assert.strictEqual(yield* Fn.encodeOutput(listed, decoded), data);
    }),
  );

  it.effect("tells a struct from the values of the same names", () =>
    Effect.gen(function* () {
      const fields = { name: Abi.string, age: Abi.uint256 };
      const value = { name: "ada", age: 36n };
      const struct = encodeFunctionResult({
        abi: parseAbi(["function f() view returns ((string name, uint256 age))"]),
        result: value,
      });
      const several = encodeFunctionResult({
        abi: parseAbi(["function f() view returns (string name, uint256 age)"]),
        result: [value.name, value.age],
      });
      assert.notStrictEqual(struct, several);
      const one = Fn.view("f", { outputs: Abi.struct(fields) });
      const two = Fn.view("f", { outputs: fields });
      assert.deepStrictEqual(yield* Fn.decodeOutput(one, struct), value);
      assert.deepStrictEqual(yield* Fn.decodeOutput(two, several), value);
      assert.strictEqual(yield* Fn.encodeOutput(one, value), struct);
      assert.strictEqual(yield* Fn.encodeOutput(two, value), several);
    }),
  );

  it.effect("reads a struct as its class", () =>
    Effect.gen(function* () {
      const data = encodeFunctionResult({
        abi: morpho,
        functionName: "position",
        result: { supplyShares: 7n, collateral: 9n },
      });
      const decoded = yield* Fn.decodeOutput(position, data);
      assert.instanceOf(decoded, Position);
      assert.strictEqual(decoded.collateral, 9n);
    }),
  );

  it.effect("gives nothing for a function that returns nothing, whatever the data", () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* Fn.decodeOutput(Token.mint, "0x"));
      assert.isUndefined(yield* Fn.decodeOutput(Token.mint, `0x${"00".repeat(32)}`));
      assert.isUndefined(yield* Fn.decodeOutput(Token.mint, "0xnot hex" as Hex.Hex));
    }),
  );

  it.effect("fails when a value is expected and nothing came back: no contract may be there", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Fn.decodeOutput(Token.balanceOf, "0x"));
      assert.strictEqual(failure._tag, "AbiError");
      assert.strictEqual(
        failure.message,
        "balanceOf: it returned no data: there may be no contract at the address called, or the one there does not return what the ABI says",
      );
    }),
  );

  it.effect("fails with an AbiError on data that is not the encoding of what it returns", () =>
    Effect.gen(function* () {
      const short = yield* Effect.flip(Fn.decodeOutput(Token.balanceOf, "0x01"));
      assert.match(short.message, /^balanceOf: Cannot decode uint256/);
      const notHex = yield* Effect.flip(Fn.decodeOutput(Token.balanceOf, "0xzz" as Hex.Hex));
      assert.strictEqual(notHex._tag, "AbiError");
    }),
  );
});

describe("Fn.decodeCall", () => {
  const functions = [Erc20.transfer, Erc20.approve, Vault.deposit, supply] as const;

  it.effect("tells which function calldata calls, and with what, as viem does", () =>
    Effect.gen(function* () {
      const data = yield* Fn.encodeCall(Erc20.transfer(bob, 5n));
      const call = yield* Fn.decodeCall(functions, data);
      if (call.name !== "transfer") return assert.fail(call.name);
      assert.strictEqual(call.fn, Erc20.transfer);
      assert.deepStrictEqual<ReadonlyArray<unknown>>(call.args, [bob, 5n]);
      const abi = parseAbi(["function transfer(address to, uint256 value) returns (bool)"]);
      const viem = decodeFunctionData({ abi, data });
      assert.strictEqual(call.name, viem.functionName);
      assert.strictEqual<string>(viem.args[0].toLowerCase(), call.args[0]);
    }),
  );

  it.effect("reads back what viem wrote: a struct, a list and bytes", () =>
    Effect.gen(function* () {
      const data = encodeFunctionData({
        abi: morpho,
        functionName: "supply",
        args: [market, 7n, [alice, bob], "0xc0ffee"],
      });
      const call = yield* Fn.decodeCall(functions, data);
      if (call.name !== "supply") return assert.fail(call.name);
      assert.deepStrictEqual(call.args, [market, 7n, [alice, bob], "0xc0ffee"]);
      // and the arguments call the function again
      assert.strictEqual(yield* Fn.encodeCall(call.fn(...call.args)), data);
    }),
  );

  it.effect("reads a selector in capitals, and a function that takes nothing", () =>
    Effect.gen(function* () {
      const sync = Fn.nonpayable("sync");
      const data = `0x${sync.selector.slice(2).toUpperCase()}` as Hex.Hex;
      const call = yield* Fn.decodeCall([sync], data);
      assert.strictEqual(call.name, "sync");
      assert.deepStrictEqual<ReadonlyArray<unknown>>(call.args, []);
    }),
  );

  it.effect("two functions of one selector: the first listed is the one called", () =>
    Effect.gen(function* () {
      // both are 0xa9059cbb
      const other = Fn.nonpayable("many_msg_babbage", { inputs: [Abi.bytes1] });
      assert.strictEqual(other.selector, Erc20.transfer.selector);
      const data = yield* Fn.encodeCall(Erc20.transfer(bob, 5n));
      const first = yield* Fn.decodeCall([Erc20.transfer, other], data);
      assert.strictEqual<string>(first.name, "transfer");
      // no other is tried when the arguments are not those of the first
      const second = yield* Effect.flip(Fn.decodeCall([other, Erc20.transfer], data));
      assert.match(second.message, /^many_msg_babbage: /);
    }),
  );

  it.effect("fails on a call of any other function, and names those it knows", () =>
    Effect.gen(function* () {
      const data = yield* Fn.encodeCall(Erc721.ownerOf(1n));
      const other = yield* Effect.flip(Fn.decodeCall([Erc20.transfer, Erc20.approve], data));
      assert.strictEqual(other._tag, "AbiError");
      assert.strictEqual(
        other.message,
        "0x6352211e is the selector of none of transfer(address,uint256), approve(address,uint256)",
      );
    }),
  );

  it.effect("fails on data that is no calldata, and on arguments cut short", () =>
    Effect.gen(function* () {
      for (const data of ["0x", "0xa9059c"] as const) {
        const { message } = yield* Effect.flip(Fn.decodeCall(functions, data));
        assert.include(message, "Expected calldata, a selector of 4 bytes");
      }
      for (const data of ["0xzz", "0xa9059cb"] as const) {
        assert.strictEqual((yield* Effect.flip(Fn.decodeCall(functions, data)))._tag, "AbiError");
      }
      const data = yield* Fn.encodeCall(Erc20.transfer(bob, 5n));
      const short = yield* Effect.flip(Fn.decodeCall(functions, data.slice(0, -2) as Hex.Hex));
      assert.match(short.message, /^transfer: /);
    }),
  );
});

describe("a function that is no definition", () => {
  // Nothing throws where a function is defined: every use of it fails, and says why.
  const notAType = Schema.String as never as Abi.Type<string>;

  it.effect("fails to encode when an input is not a Solidity type", () =>
    Effect.gen(function* () {
      const broken = Fn.nonpayable("broken", { inputs: [notAType] });
      assert.strictEqual(broken.signature, "broken(invalid)");
      assert.deepStrictEqual(broken("text").args, ["text"]);
      const failure = yield* Effect.flip(Fn.encodeCall(broken("text")));
      assert.strictEqual(
        failure.message,
        "broken: Not a Solidity type: a type is built from the types of Abi",
      );
      // and so does a call of it
      const call = yield* Effect.flip(Call.encode({ to: VAULT, data: broken("text") }));
      assert.strictEqual(call.message, failure.message);
    }),
  );

  it.effect("fails to decode when an output is not one", () =>
    Effect.gen(function* () {
      const broken = Fn.view("broken", { outputs: notAType });
      const failure = yield* Effect.flip(Fn.decodeOutput(broken, `0x${"00".repeat(32)}`));
      assert.strictEqual(
        failure.message,
        "broken: Not a Solidity type: a type is built from the types of Abi",
      );
    }),
  );

  it.effect("fails to decode when a returned value is named by a number", () =>
    Effect.gen(function* () {
      // such a key comes first, whatever the order it is written in: the values would be swapped
      const broken = Fn.view("broken", {
        outputs: { amount: Abi.uint256, 0: Abi.bool },
      });
      const failure = yield* Effect.flip(Fn.decodeOutput(broken, `0x${"00".repeat(64)}`));
      assert.strictEqual(
        failure.message,
        'broken: A field is named by a Solidity identifier: "0" is not one',
      );
    }),
  );

  it("keeps the errors it declares, for whoever decodes a revert of it", () => {
    const deposit = Fn.nonpayable("deposit", { errors: [ExceededMaxDeposit] });
    assert.deepStrictEqual(deposit["~@ethect/core/Fn"].errors, [ExceededMaxDeposit]);
  });
});
