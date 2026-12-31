import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, type Layer, type Result } from "effect";
import {
  Abi,
  Address,
  Call,
  Contract,
  Erc20,
  Err,
  Fn,
  type Hash,
  type Hex,
  type Revert,
  type Transport,
  Tx,
  type _,
} from "../../src/index.ts";
import { NonexistentToken } from "../contract/definitions.ts";

const TOKEN = Address.zero;
const user = Address.zero;

const symbol = Fn.view("symbol", { outputs: Abi.string });
const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  outputs: Abi.uint256,
});
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  outputs: Abi.address,
  errors: [NonexistentToken],
});
const transfer = Fn.nonpayable<[to: _, value: _]>()("transfer", {
  inputs: [Abi.address, Abi.uint256],
  outputs: Abi.bool,
});
const deposit = Fn.payable("deposit");

class Paused extends Err.make("Paused") {}

/** What any read can fail with, beyond the errors of its function. */
type ReadError = Revert.Revert | Abi.Error | Transport.Error;

/** What a read needs: a transport, and the reader its layer gives. */
type Needs = Transport.Transport | Call.Reader;

/** A read as the effect it is: what it gives, fails with and needs. */
type Run<T> = Effect.Effect<Effect.Success<T>, Effect.Error<T>, Effect.Services<T>>;

// The assertions are checked by `vp check`: what runs here builds values and reads no node.
describe("the types of a call", () => {
  it("has a value only with a payable function, raw data, or no data", () => {
    expectTypeOf({ to: TOKEN, data: deposit(), value: 1n }).toExtend<Call.Call<void>>();
    expectTypeOf({ to: TOKEN, data: "0x" as Hex.Hex, value: 1n }).toExtend<Call.Call>();
    expectTypeOf({ to: TOKEN, value: 1n }).toExtend<Call.Call>();
    // no address: the bytes are the code of a deployment
    expectTypeOf({ data: "0x6080" as Hex.Hex }).toExtend<Call.Call>();
    // any function without one, and a value that is not there may be said
    expectTypeOf({ to: TOKEN, data: transfer(user, 1n) }).toExtend<Call.Call<boolean>>();
    expectTypeOf({ to: TOKEN, data: symbol(), value: undefined }).toExtend<Call.Call<string>>();
    // @ts-expect-error a function that is not payable takes no ether
    const sent: Call.Call<boolean> = { to: TOKEN, data: transfer(user, 1n), value: 1n };
    // @ts-expect-error nor does a view
    const read: Call.Call<string> = { to: TOKEN, data: symbol(), value: 1n };
    void [sent, read];
  });

  it("is what the function returns and the errors it declares", () => {
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).toExtend<
      Call.Call<Address.Address, NonexistentToken>
    >();
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).toExtend<
      Call.View<Address.Address, NonexistentToken>
    >();
    expectTypeOf({ to: TOKEN, data: ownerOf(1n) }).not.toExtend<Call.View<Address.Address>>();
    expectTypeOf({ to: TOKEN, data: transfer(user, 1n) }).not.toExtend<Call.View<boolean>>();
  });
});

describe("the types of a read run as an effect", () => {
  it("gives what the function returns, and raw bytes as bytes", () => {
    const read = balanceOf(user).at(TOKEN);
    expectTypeOf(read).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf<Run<typeof read>>().toEqualTypeOf<Effect.Effect<bigint, ReadError, Needs>>();
    const raw = Call.raw({ to: TOKEN, data: "0x70a08231" });
    expectTypeOf(raw).toEqualTypeOf<Call.RawRead>();
    expectTypeOf<Run<typeof raw>>().toEqualTypeOf<Effect.Effect<Hex.Hex, Call.Error, Needs>>();
    // without an address, the bytes run as the code of a deployment
    expectTypeOf(Call.raw({ data: "0x6080" }).pipe(Call.block(1n))).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Call.Error, Needs>
    >();
  });

  it("reads only the data of a function that reads, at an address", () => {
    // @ts-expect-error a transfer is sent, not read
    const sent: Effect.Effect<unknown, unknown, unknown> = transfer(user, 1n).at(TOKEN);
    // @ts-expect-error nor is a payable function
    const paid: Effect.Effect<unknown, unknown, unknown> = deposit().at(TOKEN);
    // @ts-expect-error the data of a function is read at an address
    const nowhere: Effect.Effect<unknown, unknown, unknown> = balanceOf(user);
    // @ts-expect-error a read sends no ether
    void (() => Call.raw({ to: TOKEN, data: "0x", value: 1n }));
    void [sent, paid, nowhere];
  });

  it("fails with the errors the function declares, and those of its contract", () => {
    const own = ownerOf(1n).at(TOKEN);
    expectTypeOf<Effect.Error<typeof own>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const Market = Contract.make({ ownerOf, symbol, Paused });
    const both = Market(TOKEN).ownerOf(1n);
    expectTypeOf<Effect.Error<typeof both>>().toEqualTypeOf<
      NonexistentToken | Paused | ReadError
    >();
    const contracts = Market(TOKEN).symbol();
    expectTypeOf<Effect.Error<typeof contracts>>().toEqualTypeOf<Paused | ReadError>();
    // a standard declares none, and a contract that extends it adds its own
    const standard = Erc20(TOKEN).balanceOf(user);
    expectTypeOf<Effect.Error<typeof standard>>().toEqualTypeOf<ReadError>();
    const Token = Contract.extend(Erc20, { Paused });
    const extended = Token(TOKEN).balanceOf(user);
    expectTypeOf<Effect.Error<typeof extended>>().toEqualTypeOf<Paused | ReadError>();
    // and one read from an ABI, by the class of its error
    const Parsed = Abi.parse(["function value() view returns (uint256)", "error Halted()"]);
    const parsed = Parsed(TOKEN).value();
    expectTypeOf<Effect.Success<typeof parsed>>().toEqualTypeOf<bigint>();
    expectTypeOf<Effect.Error<typeof parsed>>().toEqualTypeOf<
      InstanceType<typeof Parsed.Halted> | ReadError
    >();
  });
});

describe("the types of Call.all", () => {
  it("a tuple of calls gives the tuple of what they return", () => {
    const read = Call.all([
      { to: TOKEN, data: symbol() },
      { to: TOKEN, data: balanceOf(user) },
      Call.blockNumber,
    ]);
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<readonly [string, bigint, bigint], ReadError, Needs>
    >();
  });

  it("a record of calls gives a record of what they return, under the same keys", () => {
    const read = Call.all({
      symbol: { to: TOKEN, data: symbol() },
      balance: { to: TOKEN, data: balanceOf(user) },
    });
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<{ readonly symbol: string; readonly balance: bigint }, ReadError, Needs>
    >();
  });

  it("an array of calls gives an array", () => {
    const calls = [user, user].map((owner) => ({ to: TOKEN, data: balanceOf(owner) }));
    expectTypeOf(Call.all(calls)).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<bigint>, ReadError, Needs>
    >();
  });

  it("a raw entry gives bytes, in a tuple, in a record, and as a result in mode result", () => {
    const raw = { to: TOKEN, data: "0x70a08231" as Hex.Hex };
    expectTypeOf(Call.all([raw, { to: TOKEN, data: symbol() }])).toEqualTypeOf<
      Effect.Effect<readonly [Hex.Hex, string], ReadError, Needs>
    >();
    expectTypeOf(Call.all({ raw, symbol: { to: TOKEN, data: symbol() } })).toEqualTypeOf<
      Effect.Effect<{ readonly raw: Hex.Hex; readonly symbol: string }, ReadError, Needs>
    >();
    expectTypeOf(
      Call.all([raw, { to: TOKEN, data: ownerOf(1n) }], { mode: "result" }),
    ).toEqualTypeOf<
      Effect.Effect<
        readonly [
          Result.Result<Hex.Hex, Revert.Revert | Abi.Error>,
          Result.Result<Address.Address, NonexistentToken | Revert.Revert | Abi.Error>,
        ],
        Transport.Error,
        Needs
      >
    >();
    // written in place, as bytes
    expectTypeOf(Call.all([{ to: TOKEN, data: "0x18160ddd" }])).toEqualTypeOf<
      Effect.Effect<readonly [Hex.Hex], ReadError, Needs>
    >();
  });

  it("fails with the errors every call declares", () => {
    const read = Call.all([
      { to: TOKEN, data: symbol() },
      { to: TOKEN, data: ownerOf(1n) },
    ]);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const named = Call.all({
      owner: { to: TOKEN, data: ownerOf(1n) },
      symbol: { to: TOKEN, data: symbol() },
    });
    expectTypeOf<Effect.Error<typeof named>>().toEqualTypeOf<NonexistentToken | ReadError>();
    const Market = Contract.make({ symbol, Paused });
    const contracts = Call.all([{ to: TOKEN, data: Market.symbol() }, Call.chainId]);
    expectTypeOf<Effect.Error<typeof contracts>>().toEqualTypeOf<Paused | ReadError>();
  });

  it("gives each call its own outcome in mode result, and fails only with the node's failures", () => {
    const read = Call.all(
      [
        { to: TOKEN, data: symbol() },
        { to: TOKEN, data: ownerOf(1n) },
      ],
      { mode: "result" },
    );
    expectTypeOf(read).toEqualTypeOf<
      Effect.Effect<
        readonly [
          Result.Result<string, Revert.Revert | Abi.Error>,
          Result.Result<Address.Address, NonexistentToken | Revert.Revert | Abi.Error>,
        ],
        Transport.Error,
        Needs
      >
    >();
    const many = Call.all(
      [1n, 2n].map((id) => ({ to: TOKEN, data: ownerOf(id) })),
      { mode: "result" },
    );
    expectTypeOf<Effect.Success<typeof many>>().toEqualTypeOf<
      ReadonlyArray<Result.Result<Address.Address, NonexistentToken | Revert.Revert | Abi.Error>>
    >();
  });

  it("gives any nesting of lists and records its shape, in both modes", () => {
    const rows = [TOKEN].map((token) => ({
      symbol: Erc20(token).symbol(),
      units: Erc20(token).balanceOf(user),
    }));
    expectTypeOf(Call.all(rows)).toEqualTypeOf<
      Effect.Effect<
        ReadonlyArray<{ readonly symbol: string; readonly units: bigint }>,
        ReadError,
        Needs
      >
    >();
    const nested = {
      rows,
      pair: { of: [Call.blockNumber, { owner: { to: TOKEN, data: ownerOf(1n) } }] },
    } as const;
    expectTypeOf(Call.all(nested)).toEqualTypeOf<
      Effect.Effect<
        {
          readonly rows: ReadonlyArray<{ readonly symbol: string; readonly units: bigint }>;
          readonly pair: { readonly of: readonly [bigint, { readonly owner: Address.Address }] };
        },
        NonexistentToken | ReadError,
        Needs
      >
    >();
    type Outcome<A, E = never> = Result.Result<A, E | Revert.Revert | Abi.Error>;
    expectTypeOf(Call.all(nested, { mode: "result" })).toEqualTypeOf<
      Effect.Effect<
        {
          readonly rows: ReadonlyArray<{
            readonly symbol: Outcome<string>;
            readonly units: Outcome<bigint>;
          }>;
          readonly pair: {
            readonly of: readonly [
              Outcome<bigint>,
              { readonly owner: Outcome<Address.Address, NonexistentToken> },
            ];
          };
        },
        Transport.Error,
        Needs
      >
    >();
  });

  it("is given bare to a combinator, with a list and with a record", () => {
    const reads = Effect.succeed({ rows: [{ height: Call.blockNumber }] });
    expectTypeOf(reads.pipe(Effect.flatMap(Call.all))).toEqualTypeOf<
      Effect.Effect<{ readonly rows: ReadonlyArray<{ readonly height: bigint }> }, ReadError, Needs>
    >();
    const list = Effect.succeed([Call.blockNumber]);
    expectTypeOf(list.pipe(Effect.flatMap(Call.all))).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<bigint>, ReadError, Needs>
    >();
  });

  it("fails with what any read does where a record is empty, at any depth", () => {
    expectTypeOf(Call.all({})).toEqualTypeOf<Effect.Effect<{}, ReadError, Needs>>();
    expectTypeOf(Call.all({ rows: [], extra: {} })).toEqualTypeOf<
      Effect.Effect<{ readonly rows: readonly []; readonly extra: {} }, ReadError, Needs>
    >();
    expectTypeOf(Call.all({ extra: {} }, { mode: "result" })).toEqualTypeOf<
      Effect.Effect<{ readonly extra: {} }, Transport.Error, Needs>
    >();
  });

  it("gives `undefined` in the place of a call that may not be asked, in both modes", () => {
    const token = Erc20(TOKEN);
    const asked = (owner: Address.Address | undefined) => ({
      supply: token.totalSupply(),
      mine: owner && token.balanceOf(owner),
      rows: [owner && { units: token.balanceOf(owner) }],
    });
    expectTypeOf(Call.all(asked(user))).toEqualTypeOf<
      Effect.Effect<
        {
          readonly supply: bigint;
          readonly mine: bigint | undefined;
          readonly rows: ReadonlyArray<{ readonly units: bigint } | undefined>;
        },
        ReadError,
        Needs
      >
    >();
    const maybe = undefined as { to: Address.Address; data: Hex.Hex } | undefined;
    const settled = Call.all([maybe, undefined], { mode: "result" });
    expectTypeOf<Effect.Success<typeof settled>>().toEqualTypeOf<
      readonly [Result.Result<Hex.Hex, Revert.Revert | Abi.Error> | undefined, undefined]
    >();
    // the errors are those of the calls, whether they are asked or not
    const owner = undefined as Call.Read<Address.Address, NonexistentToken> | undefined;
    expectTypeOf(Call.all([owner])).toEqualTypeOf<
      Effect.Effect<readonly [Address.Address | undefined], NonexistentToken | ReadError, Needs>
    >();
    // @ts-expect-error `undefined` alone says it: not `false`
    void (() => Call.all({ mine: false }));
    // @ts-expect-error nor `null`
    void (() => Call.all([null]));
    // @ts-expect-error and not in the place of the whole
    void (() => Call.all(undefined));
  });

  it("is written over any calls in a function of the program's own", () => {
    const titled = <const C extends Call.Calls>(title: string, calls: C) =>
      Call.all({ calls, height: Call.blockNumber }).pipe((read) => ({ title, read }));
    const { read } = titled("one", { owner: { to: TOKEN, data: ownerOf(1n) } });
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<{
      readonly calls: { readonly owner: Address.Address };
      readonly height: bigint;
    }>();
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<NonexistentToken | ReadError>();
    // over a list, it gets a list
    const summed = <const C extends ReadonlyArray<Call.View<bigint>>>(calls: C) =>
      Effect.map(Call.all(calls), (found) => found.reduce((sum: bigint, one) => sum + one, 0n));
    expectTypeOf(summed([Call.blockNumber])).toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Needs>
    >();
    const stamped = <const C extends ReadonlyArray<Call.View<any, any, any>>>(calls: C) =>
      Effect.map(Call.all([Call.blockNumber, ...calls]), ([block, ...found]) => ({ block, found }));
    expectTypeOf<Effect.Success<ReturnType<typeof stamped>>["block"]>().toEqualTypeOf<bigint>();
    const counted = <const C extends ReadonlyArray<Call.Calls>>(calls: C) =>
      Effect.map(Call.all(calls, { mode: "result" }), (found) => found.length);
    expectTypeOf(counted([])).toEqualTypeOf<Effect.Effect<number, Transport.Error, Needs>>();
    // calls made at run time, of a shape no type says
    const unknown = (calls: Call.Calls) => Call.all(calls);
    expectTypeOf<Effect.Success<ReturnType<typeof unknown>>>().toEqualTypeOf<
      ReadonlyArray<unknown> | { readonly [key: string]: unknown }
    >();
    const listed = (calls: ReadonlyArray<Call.Calls>) => Call.all(calls, { mode: "result" });
    expectTypeOf<Effect.Success<ReturnType<typeof listed>>>().toEqualTypeOf<
      ReadonlyArray<unknown>
    >();
  });

  it("takes the options of a read, and reads only what can be read", () => {
    const options: Call.ReadOptions = { block: "finalized", from: user, gas: 1n, batch: false };
    expectTypeOf(Call.all([{ to: TOKEN, data: symbol() }], options)).toEqualTypeOf<
      Effect.Effect<readonly [string], ReadError, Needs>
    >();
    // @ts-expect-error a write is sent, not read
    void (() => Call.all([{ to: TOKEN, data: transfer(user, 1n) }]));
    // @ts-expect-error nor in a record
    void (() => Call.all({ sent: { to: TOKEN, data: transfer(user, 1n) } }));
    // @ts-expect-error at any depth
    void (() => Call.all([{ rows: [{ to: TOKEN, data: transfer(user, 1n) }] }]));
    // @ts-expect-error in mode result too
    void (() => Call.all({ sent: Erc20(TOKEN).transfer(user, 1n) }, { mode: "result" }));
    // @ts-expect-error the data of a function is read at an address
    void (() => Call.all([{ data: symbol() }]));
    // @ts-expect-error the only mode there is to name is "result"
    void (() => Call.all([{ to: TOKEN, data: symbol() }], { mode: "settled" }));
  });
});

describe("the types of the state of the chain", () => {
  it("each is a read of what it reads, with no error of its own", () => {
    expectTypeOf(Call.blockNumber).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.timestamp).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.chainId).toEqualTypeOf<Call.Read<number>>();
    expectTypeOf(Call.baseFee).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.gasLimit).toEqualTypeOf<Call.Read<bigint>>();
    expectTypeOf(Call.balance).toEqualTypeOf<(account: Address.Address) => Call.Read<bigint>>();
    expectTypeOf(Call.blockHash).toEqualTypeOf<(block: bigint) => Call.Read<Hash.Hash>>();
    expectTypeOf<Run<typeof Call.blockNumber>>().toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Needs>
    >();
    expectTypeOf<Run<typeof Call.chainId>>().toEqualTypeOf<
      Effect.Effect<number, ReadError, Needs>
    >();
    expectTypeOf<Run<ReturnType<typeof Call.blockHash>>>().toEqualTypeOf<
      Effect.Effect<Hash.Hash, ReadError, Needs>
    >();
  });

  it("is read beside other calls, and with the options of a read", () => {
    const read = Call.all({
      block: Call.blockNumber,
      chain: Call.chainId,
      ether: Call.balance(user),
    });
    expectTypeOf<Effect.Success<typeof read>>().toEqualTypeOf<{
      readonly block: bigint;
      readonly chain: number;
      readonly ether: bigint;
    }>();
    const beside = Call.all([
      { to: TOKEN, data: Erc20.balanceOf(user) },
      Call.blockNumber,
      Call.balance(user),
    ]);
    expectTypeOf(beside).toEqualTypeOf<
      Effect.Effect<readonly [bigint, bigint, bigint], ReadError, Needs>
    >();
    expectTypeOf(Call.balance(user).pipe(Call.block(1n))).toEqualTypeOf<
      Effect.Effect<bigint, ReadError, Needs>
    >();
  });

  it("gives each shape of a value that is a call or a list, or a call or raw bytes", () => {
    const some = (known: boolean) => {
      const read = { to: TOKEN, data: balanceOf(user) };
      return Call.all({
        list: known ? read : [],
        bytes: known ? read : Call.raw({ to: TOKEN, data: "0x70a08231" }),
      });
    };
    type Read = Effect.Success<ReturnType<typeof some>>;
    expectTypeOf<Read["list"]>().toEqualTypeOf<bigint | ReadonlyArray<never>>();
    expectTypeOf<Read["bytes"]>().toEqualTypeOf<bigint | Hex.Hex>();
    const calls = (known: boolean) =>
      Call.all({ list: known ? Call.balance(user) : [user].map((of) => Call.balance(of)) });
    expectTypeOf<Effect.Success<ReturnType<typeof calls>>["list"]>().toEqualTypeOf<
      bigint | ReadonlyArray<bigint>
    >();
  });
});

describe("the types of Call.batching", () => {
  it("is a layer that needs nothing and gives the reader, as Call.direct is", () => {
    expectTypeOf(Call.batching({})).toEqualTypeOf<Layer.Layer<Call.Reader>>();
    expectTypeOf(Call.direct).toEqualTypeOf<Layer.Layer<Call.Reader>>();
    // @ts-expect-error batching is not turned off: the reader that does not batch is Call.direct
    void (() => Call.batching(false));
    expectTypeOf(Call.batching).toBeCallableWith({
      window: "20 millis",
      maxCalls: 200,
      maxBytes: 64 * 1024,
      multicall: "deployless",
    });
    expectTypeOf(Call.batching).toBeCallableWith({ multicall: TOKEN, window: 0 });
    // @ts-expect-error on is the default: batching is tuned
    void (() => Call.batching(true));
    // @ts-expect-error the aggregator is an address, or "deployless"
    void (() => Call.batching({ multicall: "0xca11" }));
  });
});

describe("the types of Call.suffix", () => {
  const code: Hex.Hex = "0x01";

  it("a call keeps its type: what it gives, what it reverts with, whether it takes ether", () => {
    const token = Contract.make({ symbol, ownerOf, transfer, deposit })(TOKEN);
    const read = token.ownerOf(1n);
    expectTypeOf(read.pipe(Call.suffix(code))).toEqualTypeOf(read);
    const sent = token.transfer(user, 1n);
    expectTypeOf(sent.pipe(Call.suffix(code))).toEqualTypeOf(sent);
    const paid = token.deposit();
    expectTypeOf(paid.pipe(Call.suffix(code), Tx.value(1n))).toEqualTypeOf(paid);
    // @ts-expect-error a call that takes no ether still takes none
    void (() => sent.pipe(Call.suffix(code), Tx.value(1n)));
    const plain = { to: TOKEN, data: ownerOf(1n) };
    expectTypeOf(Call.suffix(code)(plain)).toEqualTypeOf(plain);
  });

  it("maps over a list of calls", () => {
    const calls: ReadonlyArray<Call.Call> = [];
    expectTypeOf(calls.map(Call.suffix(code))).toEqualTypeOf<Array<Call.Call>>();
  });

  it("codes can be refused, and the suffix is bytes", () => {
    expectTypeOf(Call.attribution(["my-app"])).toEqualTypeOf<Effect.Effect<Hex.Hex, Abi.Error>>();
    // @ts-expect-error a code is no suffix: `Call.attribution` writes it as one
    void (() => Call.suffix("my-app"));
  });
});

describe("the keys of the options of a read", () => {
  const calls = [balanceOf(user).at(TOKEN)] as const;
  const atStart = { batch: false, blockNumber: 0n };

  it("are those it knows, in options kept in a variable too", () => {
    void (() => [
      // @ts-expect-error give `block`: the latest block was read
      Call.all(calls, atStart),
      // @ts-expect-error nor beside a mode
      Call.all(calls, { ...atStart, mode: "result" }),
      // @ts-expect-error nor written in the call
      Call.all(calls, { batch: false, blockNumber: 0n }),
      // @ts-expect-error another answer was forgotten
      Call.forget(calls[0], atStart),
      // @ts-expect-error the key was the one of another block
      Call.cacheKey(calls[0], atStart),
      // @ts-expect-error a mode is one it has
      Call.all(calls, { mode: "results" }),
    ]);
  });

  it("are refused in a sentence, which names the key and the right one", () => {
    // The compiler shows the type of such a key: "Type 'bigint' is not assignable to type '…'".
    // That sentence is the one value the key takes, so this compiles while the words are these.
    void (() => [
      Call.all(calls, {
        blockNumber: "`blockNumber` is no option of Call.all: give `block`",
        account: "`account` is no option of Call.all: give `from`",
        allowFailure: "`allowFailure` is no option of Call.all: give `mode`",
        concurrency: "`concurrency` is no option of Call.all",
      }),
      Call.forget(calls[0], {
        blockNumber: "`blockNumber` is no option of Call.forget: give `block`",
        mode: "`mode` is no option of Call.forget",
      }),
      Call.cacheKey(calls[0], {
        account: "`account` is no option of Call.cacheKey: give `from`",
      }),
    ]);
    // what has any type fits a sentence: it is refused as before
    const answer: any = 5;
    void (() => [
      // @ts-expect-error the block of a server's answer
      Call.all(calls, { blockNumber: answer }),
      // @ts-expect-error nor to forget
      Call.forget(calls[0], { blockNumber: answer }),
    ]);
  });

  it("change nothing of what is inferred", () => {
    const outcomes = Call.all(calls, { mode: "result" });
    expectTypeOf(outcomes).toEqualTypeOf<
      Effect.Effect<
        readonly [Result.Result<bigint, Revert.Revert | Abi.Error>],
        Transport.Error,
        Needs
      >
    >();
    const saved = { block: 1n, mode: "result" } as const;
    expectTypeOf(Call.all(calls, saved)).toEqualTypeOf<typeof outcomes>();
    const plain = Call.all(calls);
    expectTypeOf(Call.all(calls, undefined)).toEqualTypeOf<typeof plain>();
    const block = { block: 1n, batch: false };
    expectTypeOf(Call.all(calls, block)).toEqualTypeOf<typeof plain>();
    const some = (at: bigint | undefined) =>
      Call.all(calls, { ...(at !== undefined && { block: at }), fresh: true });
    expectTypeOf(some).returns.toEqualTypeOf<typeof plain>();
  });

  it("go through a function of the program", () => {
    const plain = (options?: Call.ReadOptions) => Call.all(calls, options);
    const either = <M extends "result" | undefined = undefined>(
      options?: Call.ReadOptions & { readonly mode?: M },
    ) => Call.all(calls, options);
    void [plain, either];
  });
});
