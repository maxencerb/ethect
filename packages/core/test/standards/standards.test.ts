import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Abi as ViemAbi,
  encodeErrorResult,
  encodeFunctionData,
  encodeFunctionResult,
  erc1155Abi,
  erc20Abi,
  erc4626Abi,
  erc721Abi,
  parseAbi,
  toEventSelector,
  toEventSignature,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import {
  Abi,
  AbiError,
  type Address,
  Call,
  Erc1155,
  Erc20,
  Erc4626,
  Erc721,
  Ev,
  Fn,
  Revert,
} from "../../src/index.ts";
import { definitionOf as eventOf } from "../../src/contract/internal/event.ts";
import * as FakeReader from "../call/fakeReader.ts";
import { emitted, fieldsOf } from "../contract/logs.ts";
import * as Signatures from "./signatures.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** A built-in contract, as its module exports it. */
interface Standard {
  readonly fn: Readonly<Record<string, unknown>>;
  readonly ev: Readonly<Record<string, Ev.Any>>;
  readonly err: object;
}

const standards: ReadonlyArray<
  readonly [name: string, module: Standard, viem: ViemAbi, signatures: ReadonlyArray<string>]
> = [
  ["Erc20", Erc20, erc20Abi, Signatures.erc20],
  ["Erc721", Erc721, erc721Abi, Signatures.erc721],
  ["Erc1155", Erc1155, erc1155Abi, Signatures.erc1155],
  ["Erc4626", Erc4626, erc4626Abi, Signatures.erc4626],
];

const isFunction = (one: unknown): one is Fn.Any =>
  typeof one === "object" && one !== null && "signature" in one;

/** The functions of a contract by their signatures: a name that several share is not one. */
const functionsOf = (fn: Readonly<Record<string, unknown>>): ReadonlyMap<string, Fn.Any> =>
  new Map(
    Object.values(fn)
      .filter(isFunction)
      .map((one) => [one.signature, one]),
  );

const eventsOf = (ev: Readonly<Record<string, Ev.Any>>) =>
  new Map(Object.values(ev).map((event) => [eventOf(event)!.signature, eventOf(event)!]));

/** A value of a Solidity type, the same each time. */
const sample = (type: string): unknown => {
  if (type.endsWith("[]")) return [sample(type.slice(0, -2)), sample(type.slice(0, -2))];
  if (type === "address") return alice;
  if (type === "bool") return true;
  if (type === "string") return "ipfs://token";
  if (type === "bytes") return "0x1234";
  if (type === "bytes4") return "0x80ac58cd";
  if (type === "uint8") return 6;
  if (type === "uint256") return 7n;
  throw new Error(`no sample of ${type}`);
};

const only = <Kind extends ViemAbi[number]["type"]>(abi: ViemAbi, kind: Kind) =>
  abi.filter((item): item is Extract<ViemAbi[number], { type: Kind }> => item.type === kind);

describe.each(standards)("%s", (_, standard, viem, signatures) => {
  const functions = functionsOf(standard.fn);
  const events = eventsOf(standard.ev);

  it("declares no error", () => {
    assert.deepStrictEqual(standard.err, {});
    for (const fn of functions.values()) assert.deepStrictEqual(fn["~@ethect/core/Fn"].errors, []);
  });

  it("has every function of viem's ABI, by its signature, and no other", () => {
    const theirs = only(viem, "function").map((item) => toFunctionSignature(item));
    assert.sameMembers([...functions.keys()], theirs);
    assert.lengthOf(theirs, functions.size);
    for (const item of only(viem, "function")) {
      const fn = functions.get(toFunctionSignature(item))!;
      assert.strictEqual(fn.name, item.name);
      assert.strictEqual(fn.selector, toFunctionSelector(item));
    }
  });

  it.effect("encodes each call, and decodes what each returns, as viem does", () =>
    Effect.gen(function* () {
      for (const item of only(viem, "function")) {
        const fn = functions.get(toFunctionSignature(item))!;
        const args = item.inputs.map((input) => sample(input.type));
        assert.strictEqual(
          yield* Fn.encodeInput(fn, ...args),
          encodeFunctionData({ abi: [item], args } as never),
          fn.signature,
        );
        const [result] = item.outputs.map((output) => sample(output.type));
        assert.isBelow(item.outputs.length, 2);
        const returned = encodeFunctionResult({ abi: [item], result } as never);
        assert.deepStrictEqual(yield* Fn.decodeOutput(fn, returned), result, fn.signature);
      }
    }),
  );

  it("has every event of viem's ABI, by its signature, and no other", () => {
    const theirs = only(viem, "event").map((item) => toEventSignature(item));
    assert.sameMembers([...events.keys()], theirs);
    for (const item of only(viem, "event")) {
      const event = events.get(toEventSignature(item))!;
      assert.strictEqual(event.name, item.name);
      assert.strictEqual(event.topic, toEventSelector(item));
      // the same fields are in topics
      assert.lengthOf(event.indexed.names, item.inputs.filter((input) => input.indexed).length);
    }
  });

  it("decodes each event from the log viem encodes", () => {
    for (const item of only(viem, "event")) {
      const event = Object.values(standard.ev).find(
        (one) => eventOf(one)!.signature === toEventSignature(item),
      )!;
      const args = Object.fromEntries(
        item.inputs.map((input) => [input.name!, sample(input.type)]),
      );
      const [decoded] = Ev.decode(event, [emitted(TOKEN, [item], item.name, args)]);
      // by position: the names are the EIP's, which are not always viem's
      const { indexed, data } = eventOf(event)!;
      const fields = fieldsOf(decoded!);
      const hashed = (input: (typeof item.inputs)[number]) =>
        input.indexed === true && (input.type === "string" || input.type.endsWith("]"));
      const expected = [
        ...item.inputs.filter((input) => input.indexed),
        ...item.inputs.filter((input) => !input.indexed),
      ];
      [...indexed.names, ...data.names].forEach((name, at) => {
        if (!hashed(expected[at]!)) {
          assert.deepStrictEqual(fields[name], sample(expected[at]!.type), `${item.name}.${name}`);
        }
      });
    }
  });

  it("is what `Abi.parse` gives for the signatures of the EIP", () => {
    const Parsed = Abi.parse(signatures as ReadonlyArray<string>);
    assert.sameMembers(Object.keys(standard.fn), Object.keys(Parsed.fn));
    const parsed = functionsOf(Parsed.fn);
    assert.sameMembers([...functions.keys()], [...parsed.keys()]);
    for (const [signature, fn] of functions) {
      const other = parsed.get(signature)!;
      assert.strictEqual(fn.name, other.name);
      assert.strictEqual(fn.selector, other.selector);
      assert.strictEqual(fn.mutability, other.mutability, signature);
    }
    // a name that several functions share has no signature, on either side
    for (const [key, one] of Object.entries(standard.fn)) {
      assert.strictEqual(isFunction(one), isFunction(Parsed.fn[key]), key);
    }
    assert.sameMembers(Object.keys(standard.ev), Object.keys(Parsed.ev));
    for (const [name, event] of Object.entries(standard.ev)) {
      const [mine, other] = [eventOf(event)!, eventOf(Parsed.ev[name])!];
      assert.strictEqual(mine.signature, other.signature);
      assert.strictEqual(mine.topic, other.topic);
      // the names of the fields too: they are what a decoded event holds
      assert.deepStrictEqual(mine.indexed.names, other.indexed.names, name);
      assert.deepStrictEqual(mine.data.names, other.data.names, name);
    }
    assert.deepStrictEqual(Parsed.err, {});
  });

  it("has each function under its name, and each event under its own", () => {
    for (const [key, one] of Object.entries(standard.fn)) {
      if (isFunction(one)) assert.include([one.name, one.signature], key);
    }
    for (const [key, event] of Object.entries(standard.ev)) {
      assert.strictEqual(eventOf(event)!.name, key);
    }
  });
});

describe("where the EIPs and viem's ABIs differ", () => {
  /** The mutability of each function, by its signature, where it is not viem's. */
  const mutabilities = (standard: Standard, viem: ViemAbi) =>
    only(viem, "function").flatMap((item) => {
      const fn = functionsOf(standard.fn).get(toFunctionSignature(item))!;
      return fn.mutability === item.stateMutability
        ? []
        : [`${fn.signature}: ${fn.mutability}, viem ${item.stateMutability}`];
    });

  /** The names of the fields of each event, where they are not viem's. */
  const names = (standard: Standard, viem: ViemAbi) =>
    only(viem, "event").flatMap((item) => {
      const { indexed, data } = eventsOf(standard.ev).get(toEventSignature(item))!;
      const theirs = [
        ...item.inputs.filter((input) => input.indexed),
        ...item.inputs.filter((input) => !input.indexed),
      ].map((input) => input.name);
      return [...indexed.names, ...data.names].flatMap((name, at) =>
        name === theirs[at] ? [] : [`${item.name}.${name}, viem ${theirs[at]}`],
      );
    });

  it("ERC-20 is viem's, item for item", () => {
    assert.deepStrictEqual(mutabilities(Erc20, erc20Abi), []);
    assert.deepStrictEqual(names(Erc20, erc20Abi), []);
    assert.lengthOf(only(erc20Abi, "error"), 0);
  });

  it("ERC-721: `safeTransferFrom` with data is payable, and `Approval` names who is approved", () => {
    // the EIP declares both `safeTransferFrom` as `external payable`
    assert.deepStrictEqual(mutabilities(Erc721, erc721Abi), [
      "safeTransferFrom(address,address,uint256,bytes): payable, viem nonpayable",
    ]);
    // event Approval(address indexed _owner, address indexed _approved, uint256 indexed _tokenId)
    assert.deepStrictEqual(names(Erc721, erc721Abi), ["Approval.approved, viem spender"]);
    assert.lengthOf(only(erc721Abi, "error"), 0);
  });

  it("ERC-1155: no error, where viem has seven, and `ApprovalForAll` names the owner", () => {
    assert.deepStrictEqual(mutabilities(Erc1155, erc1155Abi), []);
    // event ApprovalForAll(address indexed _owner, address indexed _operator, bool _approved)
    assert.deepStrictEqual(names(Erc1155, erc1155Abi), ["ApprovalForAll.owner, viem account"]);
    // those of ERC-6093, which is another standard: a token may revert with others
    assert.deepStrictEqual(
      only(erc1155Abi, "error").map((item) => item.name),
      [
        "ERC1155InsufficientBalance",
        "ERC1155InvalidApprover",
        "ERC1155InvalidArrayLength",
        "ERC1155InvalidOperator",
        "ERC1155InvalidReceiver",
        "ERC1155InvalidSender",
        "ERC1155MissingApprovalForAll",
      ],
    );
    assert.deepStrictEqual(Erc1155.err, {});
  });

  it("ERC-4626: `Deposit` names the owner of the shares", () => {
    assert.deepStrictEqual(mutabilities(Erc4626, erc4626Abi), []);
    // event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)
    assert.deepStrictEqual(names(Erc4626, erc4626Abi), ["Deposit.owner, viem receiver"]);
    assert.lengthOf(only(erc4626Abi, "error"), 0);
  });
});

describe("Erc4626", () => {
  it("is also its share token: the functions and the events of Erc20, the same ones", () => {
    for (const [name, fn] of Object.entries(Erc20.fn)) {
      assert.strictEqual(Erc4626.fn[name as keyof typeof Erc20.fn], fn, name);
    }
    assert.strictEqual(Erc4626.ev.Transfer, Erc20.ev.Transfer);
    assert.strictEqual(Erc4626.ev.Approval, Erc20.ev.Approval);
    // so a transfer of shares decodes as a transfer of any token does
    const log = emitted(TOKEN, erc20Abi, "Transfer", { from: alice, to: bob, value: 5n });
    const [moved] = Ev.decode(Erc4626.ev.Transfer, [log]);
    assert.instanceOf(moved, Erc20.ev.Transfer);
    assert.lengthOf(Object.keys(Erc4626.fn), 9 + 16);
    assert.deepStrictEqual(Object.keys(Erc4626.ev), [
      "Transfer",
      "Approval",
      "Deposit",
      "Withdraw",
    ]);
  });

  it("builds the calls of a deposit", () => {
    const vault = Erc4626.at(TOKEN);
    const deposit = vault.deposit(100n, alice);
    assert.strictEqual(deposit.to, TOKEN);
    assert.strictEqual(deposit.fn, Erc4626.fn.deposit);
    assert.deepStrictEqual(deposit.args, [100n, alice]);
    assert.isTrue(Effect.isEffect(vault.previewDeposit(100n)));
    assert.isFalse(Effect.isEffect(deposit));
  });
});

describe("Erc721", () => {
  const three = "safeTransferFrom(address,address,uint256)";
  const four = "safeTransferFrom(address,address,uint256,bytes)";
  const nft = Erc721.at(TOKEN);

  it("has `safeTransferFrom` as one name for two functions, each under its signature", () => {
    assert.deepStrictEqual(Object.keys(Erc721.fn.safeTransferFrom), ["name", "at"]);
    assert.isUndefined(Erc721.fn.safeTransferFrom.signature);
    assert.strictEqual(Erc721.fn[three].signature, three);
    assert.strictEqual(Erc721.fn[four].signature, four);
    assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n).fn, Erc721.fn[three]);
    assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n, "0x12").fn, Erc721.fn[four]);
    assert.strictEqual(nft[four](alice, bob, 1n, "0x").fn, Erc721.fn[four]);
  });

  it("tells its transfers from those of ERC-20, though the two have one signature", () => {
    assert.strictEqual(Erc721.ev.Transfer.topic, Erc20.ev.Transfer.topic);
    const fungible = emitted(TOKEN, erc20Abi, "Transfer", { from: alice, to: bob, value: 5n });
    const token = emitted(TOKEN, erc721Abi, "Transfer", { from: alice, to: bob, tokenId: 5n }, 1);
    // the token id is in a topic, the value in the data: a log of one is no log of the other
    const [value, ...others] = Ev.decode(Erc20.ev.Transfer, [fungible, token]);
    assert.deepStrictEqual([value?.value, others.length], [5n, 0]);
    const [moved, ...rest] = Ev.decode(Erc721.ev.Transfer, [fungible, token]);
    assert.deepStrictEqual([moved?.tokenId, rest.length], [5n, 0]);
  });

  it("takes a value with the four functions the EIP declares payable", () => {
    assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n, { value: 3n }).value, 3n);
    assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n, "0x12", { value: 4n }).value, 4n);
    assert.strictEqual(nft.safeTransferFrom(alice, bob, 1n, { value: 3n }).fn, Erc721.fn[three]);
    assert.strictEqual(nft.transferFrom(alice, bob, 1n, { value: 5n }).value, 5n);
    assert.strictEqual(nft.approve(bob, 1n, { value: 6n }).value, 6n);
    assert.strictEqual(nft.approve(bob, 1n).value, 0n);
    assert.deepStrictEqual(
      [...functionsOf(Erc721.fn).values()]
        .filter((fn) => fn.mutability === "payable")
        .map((fn) => fn.signature),
      ["transferFrom(address,address,uint256)", "approve(address,uint256)", three, four],
    );
  });
});

describe("extend, of a built-in contract", () => {
  const permit =
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)";
  const insufficient =
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)";

  it("takes signatures, read as `Abi.parse` reads them", () => {
    const Token = Erc20.extend([permit, insufficient]);
    const Parsed = Abi.parse([permit, insufficient]);
    assert.deepStrictEqual(Object.keys(Token.fn), [...Object.keys(Erc20.fn), "permit"]);
    assert.strictEqual(Token.fn.permit.selector, Parsed.fn.permit.selector);
    assert.strictEqual(Token.fn.permit.signature, Parsed.fn.permit.signature);
    assert.deepStrictEqual(Object.keys(Token.err), ["ERC20InsufficientBalance"]);
    assert.strictEqual(
      Token.err.ERC20InsufficientBalance.selector,
      Parsed.err.ERC20InsufficientBalance.selector,
    );
    assert.strictEqual(Token.ev.Transfer, Erc20.ev.Transfer);
    // the standard is left as it is
    assert.deepStrictEqual(Erc20.err, {});
    assert.isFalse("permit" in Erc20.fn);
  });

  it("gives with signatures what it gives with the contract they parse to", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    const [Written, Given] = [Erc20.extend([permit, insufficient]), Erc20.extend(Parsed)];
    assert.deepStrictEqual(Object.keys(Written.fn), Object.keys(Given.fn));
    assert.deepStrictEqual(Object.keys(Written.err), Object.keys(Given.err));
    assert.strictEqual(Given.fn.permit.selector, Written.fn.permit.selector);
    // given the contract, its error is the class that contract holds
    assert.strictEqual(Given.err.ERC20InsufficientBalance, Parsed.err.ERC20InsufficientBalance);
    // a struct declared in the list is used by name, as in `Abi.parse`
    const Market = Erc4626.extend([
      "struct Fee { uint16 bps; address receiver; }",
      "function fee() view returns (Fee)",
    ]);
    assert.strictEqual(Market.fn.fee.signature, "fee()");
    assert.strictEqual(Market.fn.deposit, Erc4626.fn.deposit);
  });

  it.effect("makes the errors it is given those of every function of the standard", () =>
    Effect.gen(function* () {
      const Token = Erc20.extend([insufficient]);
      const data = encodeErrorResult({
        abi: parseAbi([insufficient]),
        args: [alice, 1n, 2n],
      });
      const reverting = FakeReader.make(() =>
        Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as never, data })),
      );
      const failure = yield* Effect.flip(reverting.provide(Token.at(TOKEN).balanceOf(alice)));
      assert.instanceOf(failure, Token.err.ERC20InsufficientBalance);
      assert.strictEqual(failure.needed, 2n);
      // the standard alone does not know the error
      assert.instanceOf(
        yield* Effect.flip(reverting.provide(Erc20.at(TOKEN).balanceOf(alice))),
        Revert.Unknown,
      );
    }),
  );

  it("takes a contract, and gives one that is extended again with a contract", () => {
    const Harvest = Abi.fromJson([
      { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    ] as const);
    const MyVault = Erc4626.extend(Harvest);
    assert.strictEqual(MyVault.at(TOKEN).harvest().fn, MyVault.fn.harvest);
    assert.strictEqual(MyVault.fn.deposit, Erc4626.fn.deposit);
    const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]).extend(MyVault);
    assert.deepStrictEqual(Object.keys(Pool.fn), ["swap", ...Object.keys(MyVault.fn)]);
    // a module is a contract: it holds `fn`, `ev` and `err`
    const WithNft = Pool.extend(Erc1155);
    assert.strictEqual(WithNft.fn.uri, Erc1155.fn.uri);
    assert.strictEqual(WithNft.fn.balanceOf, Erc1155.fn.balanceOf);
  });

  it.effect("corrects a function the token does not declare as the standard does", () =>
    Effect.gen(function* () {
      // a `transfer` that returns nothing: the one of the extension is the one there is
      const Usdt = Erc20.extend(["function transfer(address to, uint256 value)"]);
      assert.strictEqual(Usdt.fn.transfer.signature, Erc20.fn.transfer.signature);
      assert.isUndefined(yield* Fn.decodeOutput(Usdt.fn.transfer, "0x"));
      // which the standard's cannot read: it waits for a `bool`
      const unread = yield* Effect.flip(Fn.decodeOutput(Erc20.fn.transfer, "0x"));
      assert.instanceOf(unread, AbiError.AbiError);
      const { data } = yield* Call.encode(Usdt.at(TOKEN).transfer(bob, 1n));
      assert.strictEqual(data, (yield* Call.encode(Erc20.at(TOKEN).transfer(bob, 1n))).data);
    }),
  );

  it("never throws: what is neither signatures nor a contract adds nothing", () => {
    // the types refuse each of these
    const extend = Erc20.extend as unknown as (more: unknown) => typeof Erc20;
    for (const more of [undefined, null, 1, {}, "function burn(uint256 value)", [1, null]]) {
      assert.deepStrictEqual(Object.keys(extend(more).fn), Object.keys(Erc20.fn));
    }
    // a signature that does not parse gives a definition that fails where it is used
    const signatures: ReadonlyArray<string> = ["function broken(adress to)", "not a signature"];
    const Broken = Erc20.extend(signatures);
    assert.strictEqual<unknown>(Broken.fn["balanceOf"], Erc20.fn.balanceOf);
    assert.isTrue("broken" in Broken.fn);
    assert.lengthOf(Object.keys(Broken.fn), Object.keys(Erc20.fn).length + 1);
  });

  it.effect("fails where a function whose signature does not parse is used, and says why", () =>
    Effect.gen(function* () {
      const signatures: ReadonlyArray<string> = ["function broken(adress to)"];
      const Broken = Erc20.extend(signatures);
      const call = Broken.at(TOKEN)["broken"]!(alice);
      const failure = yield* Effect.flip(Call.encode(call as Call.Call<unknown, never>));
      assert.instanceOf(failure, AbiError.AbiError);
      assert.include(failure.message, "adress");
      // the functions of the standard are not touched
      assert.strictEqual(Broken.at(TOKEN)["balanceOf"]!(alice).fn, Erc20.fn.balanceOf);
    }),
  );
});
