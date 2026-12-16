import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Erc721,
  Erc1155,
  Erc4626,
  Fn,
  Tx,
} from "../../src/index.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as FakeReader from "../call/fakeReader.ts";
import { echo, TOKEN } from "../call/reads.ts";

const OTHER = "0x00000000000000000000000000000000000000aa" as Address.Address;

/** A view that takes a number and gives it back, as every function of the fake node does. */
const view = (name: string) =>
  Fn.view<[value: bigint]>()(name, { inputs: [Abi.uint256], output: Abi.uint256 });

/** The names a JS function has of its own, or inherits: a contract is a function. */
const colliding = [
  "name",
  "length",
  "constructor",
  "toString",
  "call",
  "apply",
  "bind",
  "prototype",
  "arguments",
  "caller",
] as const;

const Colliding = Contract.make({
  echo,
  name: view("name"),
  length: view("length"),
  constructor: view("constructor"),
  toString: view("toString"),
  call: view("call"),
  apply: view("apply"),
  bind: view("bind"),
  prototype: view("prototype"),
  arguments: view("arguments"),
  caller: view("caller"),
});

const Parsed = Abi.parse(
  colliding.map((name) => `function ${name}(uint256) view returns (uint256)`),
);

describe("a contract at an address", () => {
  it.effect("gives the calls of its functions there: a read is an effect, a write is data", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      const token = Erc20(TOKEN);
      const read = token.balanceOf(OTHER);
      assert.isTrue(Effect.isEffect(read));
      assert.strictEqual(read.to, TOKEN);
      assert.strictEqual(read.data.fn, Erc20.balanceOf);
      assert.deepStrictEqual(read.data.args, [OTHER]);
      const write = token.transfer(OTHER, 1n);
      assert.isFalse(Effect.isEffect(write));
      assert.strictEqual(write.to, TOKEN);
      assert.strictEqual(write.data.fn, Erc20.transfer);
      assert.isUndefined(write.value);
      // the same call as the data of the function put at the address
      const at = Erc20.transfer(OTHER, 1n).at(TOKEN);
      assert.deepStrictEqual(yield* Call.encode(at), yield* Call.encode(write));
      assert.deepStrictEqual(
        yield* Call.encode(Erc20.balanceOf(OTHER).at(TOKEN)),
        yield* Call.encode(read),
      );
      // a write has a pipe, and nothing else of an effect
      assert.strictEqual(
        write.pipe((call) => call.to),
        TOKEN,
      );
      // read, the call is answered by the node
      assert.strictEqual(yield* Contract.make({ echo })(TOKEN).echo(3n), 3n);
    }).pipe(node.provide);
  });

  it.effect("gives each function bound to it: one taken off the contract keeps its address", () => {
    const node = FakeNode.make();
    return Effect.gen(function* () {
      const { echo: taken } = Contract.make({ echo })(TOKEN);
      const read = taken(4n);
      assert.strictEqual(read.to, TOKEN);
      assert.strictEqual(yield* read, 4n);
      // as a function given to another
      const both = yield* Effect.forEach([5n, 6n], (value) => taken(value), {
        concurrency: "unbounded",
      });
      assert.deepStrictEqual(both, [5n, 6n]);
    }).pipe(node.provide);
  });

  it("inherits nothing but the functions of its contract", () => {
    const token = Erc20(TOKEN);
    assert.isNull(Object.getPrototypeOf(Object.getPrototypeOf(token)));
    assert.notProperty(token, "toString");
    assert.notProperty(token, "hasOwnProperty");
    // its events and errors are no functions: they are on the contract, not at the address
    assert.notProperty(token, "Transfer");
    assert.isFunction(Erc20.Transfer);
    assert.deepStrictEqual(Object.keys(Object.getPrototypeOf(token)), [
      "name",
      "symbol",
      "decimals",
      "totalSupply",
      "balanceOf",
      "allowance",
      "transfer",
      "approve",
      "transferFrom",
    ]);
    // no name of a function can be where the address is held
    assert.deepStrictEqual(Object.keys(token), []);
  });

  for (const [label, contract] of [
    ["Contract.make", Colliding],
    ["Abi.parse", Parsed],
  ] as const) {
    it.effect(`of ${label}: a function named as a member of a JS function works`, () => {
      const node = FakeNode.make();
      return Effect.gen(function* () {
        const at = contract(TOKEN) as unknown as Record<
          string,
          (value: bigint) => Call.Read<bigint>
        >;
        for (const [index, name] of colliding.entries()) {
          // on the contract: the definition
          const definition = (contract as unknown as Record<string, Fn.Any>)[name]!;
          assert.isTrue(Fn.is(definition), `${name} is no definition`);
          assert.strictEqual(definition.signature, `${name}(uint256)`);
          // at an address: its call, read
          const read = at[name]!(BigInt(index));
          assert.strictEqual(read.data.fn, definition);
          assert.strictEqual(yield* read, BigInt(index), name);
        }
        assert.includeMembers(Object.keys(contract), [...colliding]);
      }).pipe(node.provide);
    });
  }

  it("of a contract that names none of them, a function's own members stay as they are", () => {
    const Plain = Contract.make({ echo });
    assert.strictEqual(typeof Plain, "function");
    assert.isFunction(Plain.call);
    assert.deepStrictEqual(Object.keys(Plain), ["echo"]);
    assert.notProperty(Plain(TOKEN), "call");
  });

  it.effect("keeps an overloaded function under its key, and under the name they share", () =>
    Effect.gen(function* () {
      const Setter = Abi.parse([
        "function set(uint256 value)",
        "function set(address owner)",
        "function get(uint256 value) view returns (uint256)",
        "function get(address owner) view returns (uint256)",
      ]);
      const setter = Setter(TOKEN);
      const byKey = setter["set(uint256)"](1n);
      assert.isFalse(Effect.isEffect(byKey));
      assert.strictEqual(byKey.data.fn.signature, "set(uint256)");
      assert.strictEqual(setter.set(OTHER).data.fn.signature, "set(address)");
      assert.strictEqual(setter.set(1n).data.fn.signature, "set(uint256)");
      // a shared name of views gives reads
      const read = setter.get(OTHER);
      assert.isTrue(Effect.isEffect(read));
      assert.strictEqual(read.data.fn.signature, "get(address)");
      assert.isTrue(Effect.isEffect(setter["get(uint256)"](1n)));
      const node = FakeNode.make();
      assert.strictEqual(yield* setter["get(uint256)"](9n).pipe(node.provide), 9n);
    }),
  );
});

describe("the standards are contracts", () => {
  it("each a function with its definitions on it", () => {
    for (const standard of [Erc20, Erc721, Erc1155, Erc4626]) {
      assert.strictEqual(typeof standard, "function");
    }
    assert.isTrue(Fn.is(Erc20.balanceOf));
    assert.isTrue(Fn.is(Erc4626.deposit));
    // the vault is its share token: the functions of ERC-20 are on it
    assert.strictEqual(Erc4626.transfer, Erc20.transfer);
    assert.strictEqual(Erc4626(TOKEN).transfer(OTHER, 1n).data.fn, Erc20.transfer);
    // ERC-721's two functions under one name, and each under its signature
    const nft = Erc721(TOKEN);
    assert.strictEqual(
      nft.safeTransferFrom(OTHER, OTHER, 1n, "0x12").data.fn.signature,
      "safeTransferFrom(address,address,uint256,bytes)",
    );
    assert.strictEqual(
      nft["safeTransferFrom(address,address,uint256)"](OTHER, OTHER, 1n).data.fn.signature,
      "safeTransferFrom(address,address,uint256)",
    );
    assert.isTrue(Effect.isEffect(nft.ownerOf(1n)));
    assert.isTrue(Effect.isEffect(Erc1155(TOKEN).balanceOf(OTHER, 1n)));
    assert.isFalse(Effect.isEffect(Erc1155(TOKEN).setApprovalForAll(OTHER, true)));
  });

  it.effect("read at an address as any contract is", () => {
    const reader = FakeReader.make(() => FakeNode.word(3n));
    return Effect.gen(function* () {
      const [supply, assets] = yield* Call.all([
        Erc20(TOKEN).totalSupply(),
        Erc4626(OTHER).totalAssets(),
      ]);
      assert.deepStrictEqual([supply, assets], [3n, 3n]);
      assert.deepStrictEqual(
        reader.requests.map(({ to }) => to),
        [TOKEN, OTHER],
      );
    }).pipe(reader.provide);
  });
});

describe("Tx.value", () => {
  const Weth = Contract.make({
    deposit: Fn.payable()("deposit", { inputs: [] }),
    withdraw: Fn.nonpayable<[wad: bigint]>()("withdraw", { inputs: [Abi.uint256] }),
  });

  it.effect("gives a payable call with ether, as a new call", () =>
    Effect.gen(function* () {
      const call = Weth(TOKEN).deposit();
      const paid = call.pipe(Tx.value(5n));
      assert.strictEqual(paid.value, 5n);
      assert.isUndefined(call.value);
      assert.strictEqual(paid.to, TOKEN);
      assert.strictEqual(paid.data, call.data);
      assert.strictEqual((yield* Call.encode(paid)).value, 5n);
      // the last one said is the value
      assert.strictEqual(call.pipe(Tx.value(1n), Tx.value(2n)).value, 2n);
      // a send of it is an effect, which nothing runs here
      assert.isTrue(Effect.isEffect(paid.pipe(Tx.send)));
    }),
  );

  it("is refused by the types on a call that takes no ether", () => {
    const call = Weth(TOKEN).withdraw(1n);
    // @ts-expect-error withdraw is not payable: it takes no ether
    assert.isFunction(() => call.pipe(Tx.value(1n)));
    // @ts-expect-error a read sends nothing
    assert.isFunction(() => Erc20(TOKEN).balanceOf(OTHER).pipe(Tx.value(1n)));
    expectTypeOf(Weth(TOKEN).deposit().pipe(Tx.value(1n))).toEqualTypeOf<
      Call.Write<void, never, "payable">
    >();
  });
});
