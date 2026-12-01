import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Abi as ViemAbi, parseAbi } from "viem";
import { Abi, type Address, Call, Err, Ev, Fn } from "../../../src/index.ts";
import { shapeOf, shapeOfError, shapeOfEvent, shapeOfFunction } from "../json/shape.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** Whether two lists of signatures declare the same contract. */
const same = (one: ReadonlyArray<string>, other: ReadonlyArray<string>) =>
  assert.deepStrictEqual(
    shapeOf(Abi.parse(one as Array<string>)),
    shapeOf(Abi.parse(other as Array<string>)),
  );

describe("Abi.parse: the grammar", () => {
  it("a function is the one a definer builds by hand", () => {
    const { fn } = Abi.parse([
      "function balanceOf(address owner) view returns (uint256)",
      "function transfer(address to, uint256 amount) returns (bool)",
      "function deposit() payable",
      "function version() pure returns (string)",
    ]);
    const byHand = {
      balanceOf: Fn.view()("balanceOf", { inputs: [Abi.address], output: Abi.uint256 }),
      transfer: Fn.nonpayable()("transfer", {
        inputs: [Abi.address, Abi.uint256],
        output: Abi.bool,
      }),
      deposit: Fn.payable()("deposit", { inputs: [] }),
      version: Fn.pure()("version", { inputs: [], output: Abi.string }),
    };
    for (const [name, defined] of Object.entries(byHand)) {
      const parsed = fn[name as keyof typeof byHand];
      assert.deepStrictEqual(shapeOfFunction(parsed), shapeOfFunction(defined), name);
    }
    assert.strictEqual(fn.balanceOf.selector, "0x70a08231");
  });

  it("a function says what it does to the chain with one word, and writes without one", () => {
    const { fn } = Abi.parse([
      "function a()",
      "function b() nonpayable",
      "function c() payable",
      "function d() view",
      "function e() pure",
      "function f() external",
      "function g() public view",
      "function h() external payable returns (bool)",
    ]);
    const mutabilities = Object.values(fn).map((one) => one.mutability);
    assert.deepStrictEqual(mutabilities, [
      "nonpayable",
      "nonpayable",
      "payable",
      "view",
      "pure",
      "nonpayable",
      "view",
      "payable",
    ]);
  });

  it("names and where a value is kept are read and not kept: arguments are by position", () => {
    same(
      [
        "function send(address to, bytes calldata data, uint256[] memory amounts, string storage note)",
      ],
      ["function send(address, bytes, uint256[], string)"],
    );
    const { fn } = Abi.parse([
      "function send(address to, bytes calldata data, uint256[] memory amounts)",
    ]);
    assert.strictEqual(fn.send.signature, "send(address,bytes,uint256[])");
    assert.deepStrictEqual(fn.send.at(TOKEN)(alice, "0x", [1n]).args, [alice, "0x", [1n]]);
  });

  it.effect(
    "returns one value, several with names as an object, and a tuple when one has none",
    () =>
      Effect.gen(function* () {
        const { fn } = Abi.parse([
          "function one() view returns (uint256 total)",
          "function named() view returns (uint112 reserve0, uint112 reserve1)",
          "function mixed() view returns (uint256 first, bool)",
          "function none()",
          "function spaced() view returns(uint8)",
        ]);
        const words = `0x${"00".repeat(31)}01${"00".repeat(31)}01` as const;
        assert.strictEqual(yield* Fn.decodeOutput(fn.one, words), 1n);
        assert.deepStrictEqual(yield* Fn.decodeOutput(fn.named, words), {
          reserve0: 1n,
          reserve1: 1n,
        });
        assert.deepStrictEqual(yield* Fn.decodeOutput(fn.mixed, words), [1n, true]);
        assert.isUndefined(yield* Fn.decodeOutput(fn.none, "0x"));
        assert.strictEqual(yield* Fn.decodeOutput(fn.spaced, words), 1);
      }),
  );

  it("an event is the one Ev.make builds: an indexed field is stored in a topic", () => {
    const { ev } = Abi.parse([
      "event Transfer(address indexed from, address indexed to, uint256 value)",
      "event Named(uint256 indexed id, string indexed name, bytes32[] indexed proof, string label)",
      "event Bare(address indexed, uint256)",
    ]);
    assert.deepStrictEqual(
      shapeOfEvent(ev.Transfer),
      shapeOfEvent(
        Ev.make("Transfer", {
          from: Abi.indexed(Abi.address),
          to: Abi.indexed(Abi.address),
          value: Abi.uint256,
        }),
      ),
    );
    // a topic holds the hash of a text or of a list: the field is that hash
    assert.deepStrictEqual(
      shapeOfEvent(ev.Named),
      shapeOfEvent(
        Ev.make("Named", {
          id: Abi.indexed(Abi.uint256),
          name: Abi.indexed(Abi.string, "hash"),
          proof: Abi.indexed(Abi.array(Abi.bytes32), "hash"),
          label: Abi.string,
        }),
      ),
    );
    // a field without a name is named by its place
    assert.deepStrictEqual(
      shapeOfEvent(ev.Bare),
      shapeOfEvent(Ev.make("Bare", { arg0: Abi.indexed(Abi.address), arg1: Abi.uint256 })),
    );
  });

  it("an error is the one Err.make builds", () => {
    const { err } = Abi.parse([
      "error InsufficientBalance(uint256 available, uint256 required)",
      "error Paused()",
      "error Bare(address, uint256 amount)",
    ]);
    assert.deepStrictEqual(
      shapeOfError(err.InsufficientBalance),
      shapeOfError(
        Err.make("InsufficientBalance", { available: Abi.uint256, required: Abi.uint256 }),
      ),
    );
    assert.deepStrictEqual(shapeOfError(err.Paused), shapeOfError(Err.make("Paused", {})));
    assert.deepStrictEqual(
      shapeOfError(err.Bare),
      shapeOfError(Err.make("Bare", { arg0: Abi.address, amount: Abi.uint256 })),
    );
    assert.strictEqual(
      new err.Bare({ arg0: alice, amount: 1n }).message,
      `Bare(arg0: ${alice}, amount: 1)`,
    );
  });

  it("a struct is used by name in the other signatures, wherever it is declared", () => {
    const signatures = [
      "function fill(Order order, Leg[2][] legs) payable returns (Order)",
      "event Filled(Order order, Leg indexed leg)",
      "error Unfillable(Order order)",
      "struct Order { address maker; uint256 amount; Leg[] legs; }",
      "struct Leg { uint8 kind; bytes data; }",
    ] as const;
    const { fn, ev, err } = Abi.parse(signatures);
    const Leg = Abi.struct({ kind: Abi.uint8, data: Abi.bytes });
    const Order = Abi.struct({ maker: Abi.address, amount: Abi.uint256, legs: Abi.array(Leg) });
    const Unfillable = Err.make("Unfillable", { order: Order });
    assert.deepStrictEqual(
      shapeOfFunction(fn.fill),
      shapeOfFunction(
        Fn.payable()("fill", {
          inputs: [Order, Abi.array(Abi.array(Leg, 2))],
          output: Order,
          errors: [Unfillable],
        }),
      ),
    );
    assert.strictEqual(
      fn.fill.signature,
      "fill((address,uint256,(uint8,bytes)[]),(uint8,bytes)[2][])",
    );
    assert.deepStrictEqual(
      shapeOfEvent(ev.Filled),
      shapeOfEvent(Ev.make("Filled", { order: Order, leg: Abi.indexed(Leg, "hash") })),
    );
    assert.deepStrictEqual(shapeOfError(err.Unfillable), shapeOfError(Unfillable));
    // what viem makes of the same list declares the same
    assert.deepStrictEqual(
      shapeOf(Abi.parse(signatures)),
      shapeOf(Abi.fromJson(parseAbi(signatures) as ViemAbi)),
    );
  });

  it.effect(
    "parameters in parentheses are a struct when each has a name, and a tuple when one has none",
    () =>
      Effect.gen(function* () {
        const { fn } = Abi.parse([
          "function set((address owner, uint256 amount) entry, (uint256, bool)[] pairs, ((uint8 a, uint8 b) inner, bytes data) nested)",
        ]);
        assert.strictEqual(
          fn.set.signature,
          "set((address,uint256),(uint256,bool)[],((uint8,uint8),bytes))",
        );
        assert.deepStrictEqual(
          shapeOfFunction(fn.set),
          shapeOfFunction(
            Fn.nonpayable()("set", {
              inputs: [
                Abi.struct({ owner: Abi.address, amount: Abi.uint256 }),
                Abi.array(Abi.tuple([Abi.uint256, Abi.bool])),
                Abi.struct({ inner: Abi.struct({ a: Abi.uint8, b: Abi.uint8 }), data: Abi.bytes }),
              ],
            }),
          ),
        );
        const call = fn.set.at(TOKEN)({ owner: alice, amount: 1n }, [[2n, true]], {
          inner: { a: 1, b: 2 },
          data: "0x",
        });
        assert.isTrue((yield* Call.encode(call)).data.startsWith(fn.set.selector));
      }),
  );

  it("address payable is an address, and uint and int are 256 bits", () => {
    same(
      ["function pay(address payable to, uint amount, int[] deltas, uint[2] pair)"],
      ["function pay(address to, uint256 amount, int256[] deltas, uint256[2] pair)"],
    );
  });

  it("a constructor, fallback and receive declare nothing", () => {
    const contract = Abi.parse([
      "constructor(address owner, (uint256 a, bool b) settings) payable",
      "constructor()",
      "fallback() external payable",
      "fallback()",
      "receive() external payable",
      "function owner() view returns (address)",
    ]);
    assert.deepStrictEqual(Object.keys(contract.fn), ["owner"]);
    assert.deepStrictEqual(contract.ev, {});
    assert.deepStrictEqual(contract.err, {});
  });

  it("spaces between words do not count", () => {
    same(
      [
        "  function   fill( Order   order ,uint256[ 2 ] sizes,( uint256 a , bool b )[ ] pairs )external   view\n  returns( bool ok ,\tuint256 )  ",
        " struct Order{address maker;uint256 amount ; } ",
        "event  Filled ( address   indexed maker ,uint256 amount )",
      ],
      [
        "function fill(Order order, uint256[2] sizes, (uint256 a, bool b)[] pairs) external view returns (bool ok, uint256)",
        "struct Order { address maker; uint256 amount; }",
        "event Filled(address indexed maker, uint256 amount)",
      ],
    );
  });

  it("a signature that is there twice declares one definition", () => {
    const { fn } = Abi.parse([
      "function symbol() view returns (string)",
      "function symbol() view returns (string)",
      "function symbol() view returns (string memory)",
    ]);
    assert.deepStrictEqual(Object.keys(fn), ["symbol"]);
    assert.strictEqual(fn.symbol.selector, "0x95d89b41");
  });

  it("a name with $ or _ in it is a name", () => {
    const { fn } = Abi.parse(["function $_fill_6GL6yc(uint256 _amount$) view returns (uint256)"]);
    assert.strictEqual(fn.$_fill_6GL6yc.signature, "$_fill_6GL6yc(uint256)");
  });
});
