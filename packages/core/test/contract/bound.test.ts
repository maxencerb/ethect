import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { inspect } from "node:util";
import { Effect } from "effect";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc20,
  Erc721,
  Erc1155,
  Erc6909,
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
  Fn.view<[value: bigint]>()(name, { inputs: [Abi.uint256], outputs: Abi.uint256 });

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

/** The same functions in a JSON ABI, read when the program runs. */
const Json = Abi.fromJson(
  colliding.map((name) => ({
    type: "function",
    name,
    stateMutability: "view",
    inputs: [{ type: "uint256", name: "value" }],
    outputs: [{ type: "uint256", name: "" }],
  })) as ReadonlyArray<unknown>,
);

/** And added to a contract that has none of them, through `Contract.extend`, or extended. */
const Extended = Contract.extend(Contract.make({ echo }), Parsed);
const ExtendedJson = Contract.extend(Json, Contract.make({ echo }));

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
    ["Abi.fromJson", Json],
    ["Contract.extend", Extended],
    ["Contract.extend of Abi.fromJson", ExtendedJson],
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
          assert.isTrue(Fn.isFn(definition), `${name} is no definition`);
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
    // inherited from `Function.prototype`, as any function's: read as a value, it is never called
    assert.strictEqual(Reflect.get(Plain, "call"), Reflect.get(Function.prototype, "call"));
    assert.deepStrictEqual(Object.keys(Plain), ["echo"]);
    assert.notProperty(Plain(TOKEN), "call");
  });

  it.effect("gives a function that, handed over as it is, takes the arguments it declares", () => {
    const reader = FakeReader.make(() => FakeNode.word(7n));
    const holders = [OTHER, TOKEN];
    return Effect.gen(function* () {
      // the index a list gives, and the list, are not arguments of `balanceOf`
      const balances = yield* Effect.forEach(holders, Erc20(TOKEN).balanceOf);
      assert.deepStrictEqual(balances, [7n, 7n]);
      const reads = holders.map(Erc20(TOKEN).balanceOf);
      assert.deepStrictEqual(
        reads.map((read) => read.data.args),
        [[OTHER], [TOKEN]],
      );
      assert.deepStrictEqual(yield* Call.all(reads), [7n, 7n]);
      // a write too
      const send = Erc20(TOKEN).transfer as (...args: Array<unknown>) => Call.Write<boolean>;
      assert.deepStrictEqual(send(OTHER, 1n, 0, []).data.args, [OTHER, 1n]);
      // the definition is as it is: its data holds what it is given
      assert.deepStrictEqual(
        (Erc20.balanceOf as (...args: Array<unknown>) => Fn.Data<bigint>)(OTHER, 0).args,
        [OTHER, 0],
      );
    }).pipe(reader.provide);
  });

  it("gives a name several functions share what it is given: it picks by it", () => {
    const Setter = Abi.parse([
      "function set(uint256 value)",
      "function set(uint256 value, uint256 index)",
    ]);
    const { set } = Setter(TOKEN);
    assert.strictEqual(set(1n, 0n).data.fn.signature, "set(uint256,uint256)");
    assert.deepStrictEqual(set(1n, 0n).data.args, [1n, 0n]);
    assert.strictEqual(set(1n).data.fn.signature, "set(uint256)");
  });

  it.effect(
    "gives a shared name handed over as it is the index too: an arrow hands the id alone",
    () => {
      const reader = FakeReader.make(() => FakeNode.word(7n));
      const Getter = Abi.parse([
        "function get(uint256 id) view returns (uint256)",
        "function get(uint256 id, uint8 index) view returns (uint256)",
      ]);
      // the bytes each sends: a selector and one word, or a selector and two
      const words = () => reader.requests.map(({ data }) => (data.length - 10) / 64);
      return Effect.gen(function* () {
        const getter = Getter(TOKEN);
        // as it is, the name takes the index `Effect.forEach` gives, and picks by it
        yield* Effect.forEach([1n, 2n], getter.get);
        assert.deepStrictEqual(words(), [2, 2]);
        // with an arrow, it is given the id alone
        yield* Effect.forEach([1n, 2n], (id) => getter.get(id));
        assert.deepStrictEqual(words(), [2, 2, 1, 1]);
      }).pipe(reader.provide);
    },
  );

  it("prints as the contract at its address", () => {
    const token = Erc20(TOKEN);
    // its type says nothing of how it prints: a lint would take it for a plain object
    const printed = token as unknown as string;
    assert.strictEqual(String(printed), `Contract(${TOKEN})`);
    assert.strictEqual(`${printed}`, `Contract(${TOKEN})`);
    // node shows its address, under the symbol it is kept at
    assert.include(inspect(token), TOKEN);
    assert.include(inspect({ token }), TOKEN);
    // the keys of its prototype are its functions, and nothing else
    assert.deepStrictEqual(Object.keys(Object.getPrototypeOf(Contract.make({ echo })(TOKEN))), [
      "echo",
    ]);
    assert.strictEqual(String(Colliding(TOKEN) as unknown as string), `Contract(${TOKEN})`);
  });

  it.effect("is taken apart by its functions, and not copied", () => {
    const reader = FakeReader.make(() => FakeNode.word(2n));
    return Effect.gen(function* () {
      const { balanceOf, transfer } = Erc20(TOKEN);
      assert.strictEqual(yield* balanceOf(OTHER), 2n);
      assert.strictEqual(transfer(OTHER, 1n).to, TOKEN);
      // a copy has none of them: they are on its prototype, read at the address
      // oxlint-disable-next-line typescript/no-misused-spread -- what a spread gives is the test
      const copy = { ...Erc20(TOKEN) };
      assert.deepStrictEqual(Object.keys(copy), []);
      assert.notProperty(copy, "balanceOf");
    }).pipe(reader.provide);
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
    for (const standard of [Erc20, Erc721, Erc1155, Erc6909, Erc4626]) {
      assert.strictEqual(typeof standard, "function");
    }
    assert.isTrue(Fn.isFn(Erc20.balanceOf));
    assert.isTrue(Fn.isFn(Erc4626.deposit));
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
    deposit: Fn.payable("deposit"),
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
