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
  erc6909Abi,
  erc721Abi,
  parseAbi,
  toEventSelector,
  toEventSignature,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc1155,
  Erc20,
  Erc4626,
  Erc6909,
  Erc721,
  Err,
  Ev,
  Fn,
  Hex,
  Revert,
} from "../../src/index.ts";
import { definitionOf as eventOf } from "../../src/contract/internal/event.ts";
import { isOverloaded } from "../../src/contract/internal/overload.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as FakeReader from "../call/fakeReader.ts";
import { emitted, fieldsOf } from "../contract/logs.ts";
import * as Erc20Module from "../../src/standards/Erc20.ts";
import * as Erc4626Module from "../../src/standards/Erc4626.ts";
import * as Signatures from "./signatures.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const bob = "0x70997970c51812dc3a7c5e88d8f8f8a8a5d0a9d3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

const erc20Names = [
  "name",
  "symbol",
  "decimals",
  "totalSupply",
  "balanceOf",
  "allowance",
  "transfer",
  "approve",
  "transferFrom",
  "Transfer",
  "Approval",
];

/**
 * Every name a standard has: what its EIP declares. The reference promises that no version adds
 * one. In `Contract.extend(mine, Erc20)` the standard is given second, so a name it gained would
 * take the place of the one a program declares, and nothing would say so.
 */
const promised: Readonly<Record<string, ReadonlyArray<string>>> = {
  Erc20: erc20Names,
  Erc721: [
    "balanceOf",
    "ownerOf",
    "safeTransferFrom",
    "transferFrom",
    "approve",
    "setApprovalForAll",
    "getApproved",
    "isApprovedForAll",
    "supportsInterface",
    "name",
    "symbol",
    "tokenURI",
    "totalSupply",
    "tokenByIndex",
    "tokenOfOwnerByIndex",
    "Transfer",
    "Approval",
    "ApprovalForAll",
    // each of the two that share a name, under its signature
    "safeTransferFrom(address,address,uint256)",
    "safeTransferFrom(address,address,uint256,bytes)",
  ],
  Erc1155: [
    "balanceOf",
    "balanceOfBatch",
    "setApprovalForAll",
    "isApprovedForAll",
    "safeTransferFrom",
    "safeBatchTransferFrom",
    "supportsInterface",
    "uri",
    "TransferSingle",
    "TransferBatch",
    "ApprovalForAll",
    "URI",
  ],
  Erc6909: [
    "balanceOf",
    "allowance",
    "isOperator",
    "transfer",
    "transferFrom",
    "approve",
    "setOperator",
    "supportsInterface",
    "name",
    "symbol",
    "decimals",
    "contractURI",
    "tokenURI",
    "totalSupply",
    "Transfer",
    "OperatorSet",
    "Approval",
  ],
  Erc4626: [
    ...erc20Names,
    "asset",
    "totalAssets",
    "convertToShares",
    "convertToAssets",
    "maxDeposit",
    "previewDeposit",
    "deposit",
    "maxMint",
    "previewMint",
    "mint",
    "maxWithdraw",
    "previewWithdraw",
    "withdraw",
    "maxRedeem",
    "previewRedeem",
    "redeem",
    "Deposit",
    "Withdraw",
  ],
};

const standards: ReadonlyArray<
  readonly [name: string, module: Contract.Any, viem: ViemAbi, signatures: ReadonlyArray<string>]
> = [
  ["Erc20", Erc20, erc20Abi, Signatures.erc20],
  ["Erc721", Erc721, erc721Abi, Signatures.erc721],
  ["Erc1155", Erc1155, erc1155Abi, Signatures.erc1155],
  ["Erc6909", Erc6909, erc6909Abi, Signatures.erc6909],
  ["Erc4626", Erc4626, erc4626Abi, Signatures.erc4626],
];

/** The functions of a contract by their signatures: a name that several share is not one. */
const functionsOf = (contract: Contract.Any): ReadonlyMap<string, Fn.Any> =>
  new Map(
    Object.values(contract)
      .filter(Fn.isFn)
      .map((one) => [one.signature, one]),
  );

const eventsOf = (contract: Contract.Any) =>
  new Map(
    Object.values(contract)
      .filter(Ev.isEv)
      .map((event) => [eventOf(event)!.signature, eventOf(event)!]),
  );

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

describe.each(standards)("%s", (name, standard, viem, signatures) => {
  const functions = functionsOf(standard);
  const events = eventsOf(standard);

  it("holds definitions and nothing else: no `at`, `fn`, `ev`, `err` or `extend`", () => {
    for (const key of ["at", "fn", "ev", "err", "extend"]) {
      assert.notInclude(Object.keys(standard), key);
      assert.isFalse(key in standard, key);
    }
    for (const [key, one] of Object.entries(standard)) {
      assert.isTrue(Fn.isFn(one) || isOverloaded(one) || Ev.isEv(one) || Err.isErr(one), key);
    }
  });

  it("has the names its EIP declares, and gains none: a program's own would be lost", () => {
    assert.sameMembers(Object.keys(standard), [...promised[name]!]);
  });

  it("declares no error", () => {
    assert.deepStrictEqual(Object.values(standard).filter(Err.isErr), []);
    for (const fn of functions.values()) assert.deepStrictEqual(fn["~@ethect/core/Fn"].errors, []);
  });

  it("has every function of viem's ABI, by its signature, and no other", () => {
    const theirs = only(viem, "function").map((item) => toFunctionSignature(item));
    assert.sameMembers([...functions.keys()], theirs);
    assert.lengthOf(theirs, functions.size);
    for (const item of only(viem, "function")) {
      const fn = functions.get(toFunctionSignature(item))!;
      // the name of the JS function is the Solidity one, and its length the number of inputs
      assert.strictEqual(fn.name, item.name);
      assert.strictEqual(fn.length, item.inputs.length);
      assert.strictEqual(fn.selector, toFunctionSelector(item));
    }
  });

  it.effect("encodes each call, and decodes what each returns, as viem does", () =>
    Effect.gen(function* () {
      for (const item of only(viem, "function")) {
        const fn = functions.get(toFunctionSignature(item))!;
        const args = item.inputs.map((input) => sample(input.type));
        const data = fn(...args);
        assert.strictEqual(data.fn, fn);
        assert.deepStrictEqual(data.args, args);
        assert.strictEqual(
          yield* Fn.encodeCall(data),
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
      const event = Object.values(standard)
        .filter(Ev.isEv)
        .find((one) => eventOf(one)!.signature === toEventSignature(item))!;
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
    assert.sameMembers(Object.keys(standard), Object.keys(Parsed));
    const parsed = functionsOf(Parsed);
    assert.sameMembers([...functions.keys()], [...parsed.keys()]);
    for (const [signature, fn] of functions) {
      const other = parsed.get(signature)!;
      assert.strictEqual(fn.name, other.name);
      assert.strictEqual(fn.selector, other.selector);
      assert.strictEqual(fn.mutability, other.mutability, signature);
    }
    // under each key, the same kind on either side: a name that several functions share is no function
    for (const [key, one] of Object.entries(standard)) {
      const other = Parsed[key];
      assert.strictEqual(Fn.isFn(one), Fn.isFn(other), key);
      assert.strictEqual(isOverloaded(one), isOverloaded(other), key);
      assert.strictEqual(Ev.isEv(one), Ev.isEv(other), key);
    }
    for (const [name, event] of Object.entries(standard).filter(([, one]) => Ev.isEv(one))) {
      const [mine, other] = [eventOf(event)!, eventOf(Parsed[name])!];
      assert.strictEqual(mine.signature, other.signature);
      assert.strictEqual(mine.topic, other.topic);
      // the names of the fields too: they are what a decoded event holds
      assert.deepStrictEqual(mine.indexed.names, other.indexed.names, name);
      assert.deepStrictEqual(mine.data.names, other.data.names, name);
    }
    assert.deepStrictEqual(Object.values(Parsed).filter(Err.isErr), []);
  });

  it("has each definition under its name, and a function also under its signature", () => {
    for (const [key, one] of Object.entries(standard)) {
      if (Fn.isFn(one)) assert.include([one.name, one.signature], key);
      else if (Ev.isEv(one)) assert.strictEqual(eventOf(one)!.name, key);
      else assert.strictEqual(one.name, key);
    }
  });
});

describe("where the EIPs and viem's ABIs differ", () => {
  /** The mutability of each function, by its signature, where it is not viem's. */
  const mutabilities = (standard: Contract.Any, viem: ViemAbi) =>
    only(viem, "function").flatMap((item) => {
      const fn = functionsOf(standard).get(toFunctionSignature(item))!;
      return fn.mutability === item.stateMutability
        ? []
        : [`${fn.signature}: ${fn.mutability}, viem ${item.stateMutability}`];
    });

  /** The names of the fields of each event, where they are not viem's. */
  const names = (standard: Contract.Any, viem: ViemAbi) =>
    only(viem, "event").flatMap((item) => {
      const { indexed, data } = eventsOf(standard).get(toEventSignature(item))!;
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
    assert.deepStrictEqual(Object.values(Erc1155).filter(Err.isErr), []);
  });

  it("ERC-6909 is viem's, item for item", () => {
    assert.deepStrictEqual(mutabilities(Erc6909, erc6909Abi), []);
    assert.deepStrictEqual(names(Erc6909, erc6909Abi), []);
    assert.lengthOf(only(erc6909Abi as ViemAbi, "error"), 0);
  });

  it("ERC-4626: `Deposit` names the owner of the shares", () => {
    assert.deepStrictEqual(mutabilities(Erc4626, erc4626Abi), []);
    // event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)
    assert.deepStrictEqual(names(Erc4626, erc4626Abi), ["Deposit.owner, viem receiver"]);
    assert.lengthOf(only(erc4626Abi, "error"), 0);
  });
});

describe("Erc4626", () => {
  it("is also its share token: every definition of Erc20, the same ones", () => {
    for (const [name, one] of Object.entries(Erc20)) {
      assert.strictEqual(Erc4626[name as keyof typeof Erc20], one, name);
    }
    assert.strictEqual(Erc4626.transfer, Erc20.transfer);
    assert.strictEqual(Erc4626.balanceOf, Erc20.balanceOf);
    assert.strictEqual(Erc4626.Transfer, Erc20.Transfer);
    assert.strictEqual(Erc4626.Approval, Erc20.Approval);
    // so a transfer of shares decodes as a transfer of any token does
    const log = emitted(TOKEN, erc20Abi, "Transfer", { from: alice, to: bob, value: 5n });
    const [moved] = Ev.decode(Erc4626.Transfer, [log]);
    assert.instanceOf(moved, Erc20.Transfer);
    assert.lengthOf([...functionsOf(Erc4626).keys()], 9 + 16);
    assert.sameMembers(
      Object.keys(Erc4626).filter((key) => Ev.isEv(Erc4626[key as keyof typeof Erc4626])),
      ["Transfer", "Approval", "Deposit", "Withdraw"],
    );
    assert.lengthOf(Object.keys(Erc4626), 9 + 16 + 4);
  });

  it("is a module of its definitions, those of ERC-20 it shares, and its contract: not `Erc20`", () => {
    const shared = Object.keys(Erc20Module).filter((key) => key !== "Erc20");
    assert.sameMembers(Object.keys(Erc4626Module), [...Object.keys(Erc4626), "Erc4626"]);
    assert.includeMembers(Object.keys(Erc4626Module), shared);
    assert.notInclude(Object.keys(Erc4626Module), "Erc20");
    assert.strictEqual(Erc4626Module.Erc4626, Erc4626);
    assert.strictEqual(Erc4626Module.transfer, Erc20Module.transfer);
    assert.strictEqual(Erc4626Module.Transfer, Erc20Module.Transfer);
  });

  it.effect("gives the data of a deposit, which a call puts at the vault's address", () =>
    Effect.gen(function* () {
      const deposit = Erc4626.deposit(100n, alice);
      assert.strictEqual(deposit.fn, Erc4626.deposit);
      assert.deepStrictEqual(deposit.args, [100n, alice]);
      // data, and no effect: a read too, until it is put at an address with `at`
      assert.isFalse(Effect.isEffect(deposit));
      assert.isFalse(Effect.isEffect(Erc4626.previewDeposit(100n)));
      assert.isTrue(Effect.isEffect(Erc4626.previewDeposit(100n).at(TOKEN)));
      assert.isTrue(Effect.isEffect(Erc4626(TOKEN).previewDeposit(100n)));
      // a write at an address is still no effect: it is sent
      assert.isFalse(Effect.isEffect(deposit.at(TOKEN)));
      assert.deepStrictEqual(yield* Call.encode({ to: TOKEN, data: deposit }), {
        to: TOKEN,
        data: encodeFunctionData({ abi: erc4626Abi, functionName: "deposit", args: [100n, alice] }),
        value: 0n,
      });
    }),
  );
});

describe("Erc721", () => {
  const three = "safeTransferFrom(address,address,uint256)";
  const four = "safeTransferFrom(address,address,uint256,bytes)";

  it("has `safeTransferFrom` as one name for two functions, each under its signature", () => {
    assert.strictEqual(Erc721.safeTransferFrom.name, "safeTransferFrom");
    assert.isUndefined(Erc721.safeTransferFrom.signature);
    assert.isFalse(Fn.isFn(Erc721.safeTransferFrom));
    // nothing of its own is enumerable: it reads as the function it is
    assert.deepStrictEqual(Object.keys(Erc721.safeTransferFrom), []);
    assert.strictEqual(Erc721[three].signature, three);
    assert.strictEqual(Erc721[four].signature, four);
    assert.strictEqual(Erc721[three].length, 3);
    assert.strictEqual(Erc721[four].length, 4);
    assert.isTrue(Fn.isFn(Erc721[three]) && Fn.isFn(Erc721[four]));
  });

  it.effect("picks the one of `safeTransferFrom` that its arguments say", () =>
    Effect.gen(function* () {
      const withoutData = Erc721.safeTransferFrom(alice, bob, 1n);
      assert.strictEqual(withoutData.fn, Erc721[three]);
      assert.strictEqual(withoutData.fn.signature, three);
      assert.deepStrictEqual(withoutData.args, [alice, bob, 1n]);
      const withData = Erc721.safeTransferFrom(alice, bob, 1n, "0x12");
      assert.strictEqual(withData.fn, Erc721[four]);
      assert.strictEqual(withData.fn.signature, four);
      assert.deepStrictEqual(withData.args, [alice, bob, 1n, "0x12"]);
      assert.strictEqual(Erc721[four](alice, bob, 1n, "0x").fn, Erc721[four]);
      // and the calldata is that one's
      const theirs = (args: ReadonlyArray<unknown>) => {
        const item = only(erc721Abi, "function").find(
          (one) => one.name === "safeTransferFrom" && one.inputs.length === args.length,
        );
        return encodeFunctionData({ abi: [item!], args } as never);
      };
      assert.strictEqual(yield* Fn.encodeCall(withoutData), theirs(withoutData.args));
      assert.strictEqual(yield* Fn.encodeCall(withData), theirs(withData.args));
    }),
  );

  it("tells its transfers from those of ERC-20, though the two have one signature", () => {
    assert.strictEqual(Erc721.Transfer.topic, Erc20.Transfer.topic);
    const fungible = emitted(TOKEN, erc20Abi, "Transfer", { from: alice, to: bob, value: 5n });
    const token = emitted(TOKEN, erc721Abi, "Transfer", { from: alice, to: bob, tokenId: 5n }, 1);
    // the token id is in a topic, the value in the data: a log of one is no log of the other
    const [value, ...others] = Ev.decode(Erc20.Transfer, [fungible, token]);
    assert.deepStrictEqual([value?.value, others.length], [5n, 0]);
    const [moved, ...rest] = Ev.decode(Erc721.Transfer, [fungible, token]);
    assert.deepStrictEqual([moved?.tokenId, rest.length], [5n, 0]);
  });

  it.effect("sends a value with the four functions the EIP declares payable", () =>
    Effect.gen(function* () {
      const valueOf = (call: Call.Call<unknown, never>) =>
        Effect.map(Call.encode(call), ({ value }) => value);
      const to = TOKEN;
      assert.strictEqual(
        yield* valueOf({ to, data: Erc721.safeTransferFrom(alice, bob, 1n), value: 3n }),
        3n,
      );
      assert.strictEqual(
        yield* valueOf({ to, data: Erc721.safeTransferFrom(alice, bob, 1n, "0x12"), value: 4n }),
        4n,
      );
      assert.strictEqual(
        yield* valueOf({ to, data: Erc721.transferFrom(alice, bob, 1n), value: 5n }),
        5n,
      );
      assert.strictEqual(yield* valueOf({ to, data: Erc721.approve(bob, 1n), value: 6n }), 6n);
      assert.strictEqual(yield* valueOf({ to, data: Erc721.approve(bob, 1n) }), 0n);
      assert.deepStrictEqual(
        [...functionsOf(Erc721).values()]
          .filter((fn) => fn.mutability === "payable")
          .map((fn) => fn.signature),
        // in the order the contract lists them
        [three, four, "transferFrom(address,address,uint256)", "approve(address,uint256)"],
      );
    }),
  );
});

describe("Erc1155", () => {
  it.effect("reads its balances at an address, with a reader that answers as a token does", () =>
    Effect.gen(function* () {
      const answers = new Map([
        [
          (yield* Fn.encodeCall(Erc1155.balanceOf(alice, 1n))) as string,
          encodeFunctionResult({ abi: erc1155Abi, functionName: "balanceOf", result: 3n }),
        ],
        [
          yield* Fn.encodeCall(Erc1155.balanceOfBatch([alice, bob], [1n, 2n])),
          encodeFunctionResult({
            abi: erc1155Abi,
            functionName: "balanceOfBatch",
            result: [3n, 4n],
          }),
        ],
        [
          yield* Fn.encodeCall(Erc1155.uri(1n)),
          encodeFunctionResult({ abi: erc1155Abi, functionName: "uri", result: "ipfs://1" }),
        ],
      ]);
      const reader = FakeReader.make((request) => answers.get(request.data) ?? "0x");
      const read = yield* reader.provide(
        Call.all({
          one: { to: TOKEN, data: Erc1155.balanceOf(alice, 1n) },
          both: { to: TOKEN, data: Erc1155.balanceOfBatch([alice, bob], [1n, 2n]) },
          uri: { to: TOKEN, data: Erc1155.uri(1n) },
        }),
      );
      assert.deepStrictEqual(read, { one: 3n, both: [3n, 4n], uri: "ipfs://1" });
      assert.deepStrictEqual(
        reader.requests.map((request) => request.to),
        [TOKEN, TOKEN, TOKEN],
      );
      assert.strictEqual(yield* reader.provide(Erc1155(TOKEN).balanceOf(alice, 1n)), 3n);
    }),
  );
});

describe("Erc6909", () => {
  it("has the interface id of the EIP, made of its seven functions", () => {
    const { balanceOf, allowance, isOperator, transfer, transferFrom, approve, setOperator } =
      Erc6909;
    const id = [balanceOf, allowance, isOperator, transfer, transferFrom, approve, setOperator]
      .map((fn) => BigInt(fn.selector))
      .reduce((one, other) => one ^ other);
    assert.strictEqual(id, 0x0f632fb3n);
  });

  it.effect.prop(
    "encodes any transfer as viem does, the id before the amount",
    [Hex.sized(20), Hex.sized(32), Hex.sized(32)],
    ([account, id, amount]) =>
      Effect.gen(function* () {
        const to = account as Address.Address;
        assert.strictEqual(
          yield* Fn.encodeCall(Erc6909.transferFrom(alice, to, BigInt(id), BigInt(amount))),
          encodeFunctionData({
            abi: erc6909Abi,
            functionName: "transferFrom",
            args: [alice, to, BigInt(id), BigInt(amount)],
          }),
        );
      }),
  );

  it.effect("asks for the decimals of an id each time: they can be told later", () =>
    Effect.gen(function* () {
      let places = 0n;
      const reader = FakeReader.make(() => FakeNode.word(places));
      const read = Erc6909(TOKEN).decimals(7n);
      assert.strictEqual(yield* reader.provide(read), 0);
      places = 6n;
      assert.strictEqual(yield* reader.provide(read), 6);
      assert.lengthOf(reader.requests, 2);
    }).pipe(Effect.provide(Call.caching({}))),
  );
});

describe("Contract.extend, of a standard", () => {
  const permit =
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)";
  const insufficient =
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)";

  it("takes the contract `Abi.parse` gives for signatures", () => {
    const Parsed = Abi.parse([permit, insufficient]);
    const Token = Contract.extend(Erc20, Parsed);
    assert.sameMembers(Object.keys(Token), [
      ...Object.keys(Erc20),
      "permit",
      "ERC20InsufficientBalance",
    ]);
    assert.strictEqual(Token.permit.selector, Parsed.permit.selector);
    assert.strictEqual(Token.permit.signature, Parsed.permit.signature);
    // its error is the class that contract holds
    assert.strictEqual(Token.ERC20InsufficientBalance, Parsed.ERC20InsufficientBalance);
    assert.strictEqual(Token.Transfer, Erc20.Transfer);
    // a function of the standard is made again, to fail with the error too
    assert.notStrictEqual(Token.balanceOf, Erc20.balanceOf);
    assert.strictEqual(Token.balanceOf.selector, Erc20.balanceOf.selector);
    assert.deepStrictEqual(Token.balanceOf["~@ethect/core/Fn"].errors, [
      Parsed.ERC20InsufficientBalance,
    ]);
    // the standard is left as it is
    assert.deepStrictEqual(Object.values(Erc20).filter(Err.isErr), []);
    assert.deepStrictEqual(Erc20.balanceOf["~@ethect/core/Fn"].errors, []);
    assert.isFalse("permit" in Erc20);
  });

  it("is the merge of any two contracts, with a struct declared in the list", () => {
    // a struct is used by name in the signatures beside it, as in any `Abi.parse`
    const Market = Contract.extend(
      Erc4626,
      Abi.parse([
        "struct Fee { uint16 bps; address receiver; }",
        "function fee() view returns (Fee)",
      ]),
    );
    assert.strictEqual(Market.fee.signature, "fee()");
    assert.strictEqual(Market.deposit, Erc4626.deposit);
    // what it gives is a contract, extended as any other
    const More = Contract.extend(Market, Abi.parse(["error Paused()"]));
    assert.deepStrictEqual(
      Object.keys(More).filter((key) => Err.isErr(More[key as keyof typeof More])),
      ["Paused"],
    );
    assert.notStrictEqual(More.deposit, Erc4626.deposit);
    assert.strictEqual(More.deposit.selector, Erc4626.deposit.selector);
  });

  it.effect("makes the errors it is given those of every function of the standard", () =>
    Effect.gen(function* () {
      const Token = Contract.extend(Erc20, Abi.parse([insufficient]));
      const data = encodeErrorResult({
        abi: parseAbi([insufficient]),
        args: [alice, 1n, 2n],
      });
      const reverting = FakeReader.make(() =>
        Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as never, data })),
      );
      const failure = yield* Effect.flip(reverting.provide(Token(TOKEN).balanceOf(alice)));
      assert.instanceOf(failure, Token.ERC20InsufficientBalance);
      assert.strictEqual(failure.needed, 2n);
      // the standard alone does not know the error
      assert.instanceOf(
        yield* Effect.flip(reverting.provide(Erc20(TOKEN).balanceOf(alice))),
        Revert.Unknown,
      );
    }),
  );

  it("takes a contract, and gives one that is extended again with a contract", () => {
    const Harvest = Abi.fromJson([
      { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    ] as const);
    const MyVault = Contract.extend(Erc4626, Harvest);
    assert.strictEqual(MyVault.harvest().fn, MyVault.harvest);
    assert.strictEqual(MyVault.deposit, Erc4626.deposit);
    const Pool = Contract.extend(
      Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]),
      MyVault,
    );
    assert.sameMembers(Object.keys(Pool), ["swap", ...Object.keys(MyVault)]);
    // a standard's module is a contract: definitions under their names
    const WithNft = Contract.extend(Pool, Erc1155);
    assert.strictEqual(WithNft.uri, Erc1155.uri);
    assert.strictEqual(WithNft.balanceOf, Erc1155.balanceOf);
    assert.strictEqual(WithNft.transfer, Erc20.transfer);
  });

  it.effect("corrects a function the token does not declare as the standard does", () =>
    Effect.gen(function* () {
      // a `transfer` that returns nothing: the one of the extension is the one there is
      const Usdt = Contract.extend(
        Erc20,
        Abi.parse(["function transfer(address to, uint256 value)"]),
      );
      assert.strictEqual(Usdt.transfer.signature, Erc20.transfer.signature);
      assert.isUndefined(yield* Fn.decodeOutput(Usdt.transfer, "0x"));
      // which the standard's cannot read: it waits for a `bool`, and an address with no code
      // answers the same. Only `Tx.simulate`, which asks for the code, gives `true`
      for (const fn of [Erc20.transfer, Erc20.approve, Erc20.transferFrom]) {
        const unread = yield* Effect.flip(Fn.decodeOutput(fn, "0x"));
        assert.instanceOf(unread, Abi.Error);
      }
      const { data } = yield* Call.encode({ to: TOKEN, data: Usdt.transfer(bob, 1n) });
      assert.strictEqual(data, yield* Fn.encodeCall(Erc20.transfer(bob, 1n)));
    }),
  );

  it("never throws: what is no contract adds nothing, and signatures go through `Abi.parse`", () => {
    // the types refuse each of these
    const extend = Contract.extend as unknown as (base: unknown, more: unknown) => Contract.Any;
    const signatures = ["function burn(uint256 value)"];
    for (const other of [undefined, null, 1, {}, "function burn(uint256 value)", signatures]) {
      assert.sameMembers(
        Object.keys(extend(Erc20, other)),
        Object.keys(Erc20),
        JSON.stringify(other),
      );
      assert.sameMembers(
        Object.keys(extend(other, Erc20)),
        Object.keys(Erc20),
        JSON.stringify(other),
      );
    }
    assert.isTrue("burn" in Contract.extend(Erc20, Abi.parse(signatures)));
  });

  it.effect("fails where a function whose signature does not parse is used, and says why", () =>
    Effect.gen(function* () {
      const signatures: ReadonlyArray<string> = ["function broken(adress to)", "not a signature"];
      const Broken = Contract.extend(Erc20, Abi.parse(signatures));
      assert.lengthOf(Object.keys(Broken), Object.keys(Erc20).length + 1);
      const broken = Broken["broken"];
      assert.isTrue(Fn.isFn(broken));
      const failure = yield* Effect.flip(Fn.encodeCall((broken as Fn.Any)(alice)));
      assert.instanceOf(failure, Abi.Error);
      assert.include(failure.message, "adress");
      // the functions of the standard are not touched
      const balanceOf = Broken["balanceOf"] as Fn.Any;
      assert.strictEqual(balanceOf(alice).fn, Erc20.balanceOf);
    }),
  );
});
