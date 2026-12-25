import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { getContractAddress } from "viem";
import {
  Abi,
  type Address,
  Call,
  Contract,
  Erc1155,
  Erc20,
  Fn,
  type Hex,
  Tx,
} from "../../../src/index.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import { Token, Vault, Window } from "../../contract/definitions.ts";
import * as CompiledDesk from "../../fixtures/contracts/Desk.ts";
import * as CompiledHybrid from "../../fixtures/contracts/Hybrid.ts";
import * as CompiledItems from "../../fixtures/contracts/Items.ts";
import * as CompiledNft from "../../fixtures/contracts/Nft.ts";
import * as CompiledSilent from "../../fixtures/contracts/Silent.ts";
import * as CompiledTaxed from "../../fixtures/contracts/Taxed.ts";
import * as CompiledToken from "../../fixtures/contracts/Token.ts";
import * as CompiledVault from "../../fixtures/contracts/Vault.ts";
import * as CompiledWindow from "../../fixtures/contracts/Window.ts";
import * as CompiledWrapped from "../../fixtures/contracts/Wrapped.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import * as Refusing from "../../harness/refusing.ts";
import { known } from "../../../src/tx/simulate/assets.ts";
import { glamsterdam } from "../../harness/glamsterdam.ts";
import { alice, bob, holding, made, send } from "./kit.ts";

const Wrapped = Contract.make(
  Abi.parse(["function deposit(address to) payable", "function sell(uint256 value)"]),
);
const Desk = Contract.make(
  Abi.parse(["function buy(address token) payable", "function grant(address token)"]),
);
const Hybrid = Contract.make(
  Abi.parse(["function give(address to, uint256 tokenId, uint256 value, bool both)"]),
);
const Taxed = Contract.make(
  Abi.parse([
    "function mint(address to, uint256 value)",
    "function transfer(address to, uint256 value) returns (bool)",
  ]),
);
const Nft = Contract.make(
  Abi.parse([
    "function mint(address to, uint256 tokenId)",
    "function transferFrom(address from, address to, uint256 tokenId)",
  ]),
);
const Items = Contract.extend(
  Erc1155,
  Abi.parse([
    "function mint(address to, uint256 id, uint256 value)",
    "function mintBatch(address to, uint256[] ids, uint256[] values)",
  ]),
);
const mint = Fn.nonpayable("mint", { inputs: [Abi.address, Abi.uint256] });

const token = (address: Address.Address, before: bigint, after: bigint): Tx.Change.Token => ({
  _tag: "Token",
  token: address,
  before,
  after,
  diff: after - before,
});

const nft = (
  address: Address.Address,
  id: bigint,
  before: bigint,
  after: bigint,
): Tx.Change.Nft => ({ _tag: "Nft", token: address, id, before, after, diff: after - before });

/** Runs a preview, and gives it with the methods it asked the node for. */
const counted = <A, E, R>(preview: Effect.Effect<A, E, R>) => {
  const counting = Counting.make();
  return Effect.map(counting.provide(preview), (gives) => ({
    ...gives,
    asked: counting.requests.map(({ method }) => method),
  }));
};
const ONCE = ["eth_simulateV1"];
const TWICE = ["eth_simulateV1", "eth_simulateV1"];

/** A token and a vault of it, with 1,000 for Alice. */
const deposit = Effect.gen(function* () {
  const asset = yield* deploy(CompiledToken);
  const vault = yield* deploy(CompiledVault, asset, 500n);
  yield* send(alice, { to: asset, data: Token.mint(alice, 1_000n) });
  return { asset, vault };
});

anvil("Tx.preview", (it) => {
  it.effect("a deposit: the token given, the shares got, and what each call returned", () =>
    Effect.gen(function* () {
      const { asset, vault } = yield* deposit;
      const calls = [
        { to: asset, data: Token.approve(vault, 100n) },
        { to: vault, data: Vault.deposit(100n, alice) },
      ] as const;
      const before = yield* Eth.blockNumber();
      const preview = yield* counted(Tx.preview(calls, { from: alice }));
      assert.deepStrictEqual(preview.changes, [token(asset, 1_000n, 900n), token(vault, 0n, 100n)]);
      assert.deepStrictEqual(preview.unread, []);
      assert.deepStrictEqual(preview.approvals, []);
      assert.deepStrictEqual(preview.results, [true, 100n]);
      // both are the target of a call: they were read at once
      assert.deepStrictEqual(preview.asked, ONCE);
      // the limits are those of a simulation without the reads
      const { gas } = yield* Tx.simulate(calls, { from: alice, method: "simulateV1" });
      assert.deepStrictEqual(preview.gas, gas);
      // nothing was sent
      assert.strictEqual(yield* Eth.blockNumber(), before);
      assert.strictEqual(yield* Token.balanceOf(alice).at(asset), 1_000n);

      // one call alone, whose token is no target: found in its events, and read by a second request
      yield* send(alice, calls[0]);
      const one = yield* counted(Tx.preview(calls[1], { from: alice }));
      assert.sameDeepMembers([...one.changes], [...preview.changes]);
      assert.deepStrictEqual(one.asked, TWICE);
      // named, it takes one
      const named = yield* counted(Tx.preview(calls[1], { from: alice, tokens: [asset] }));
      assert.deepStrictEqual(named.changes, preview.changes);
      assert.deepStrictEqual(named.asked, ONCE);
    }),
  );

  it.effect(
    "a swap that gives ether back, one through another contract, and one with no event",
    () =>
      Effect.gen(function* () {
        const wrapped = yield* deploy(CompiledWrapped);
        const desk = yield* deploy(CompiledDesk);
        const eth = yield* Eth.getBalance(alice, "latest");
        const ether = (diff: bigint): Tx.Change.Ether => ({
          _tag: "Ether",
          before: eth,
          after: eth + diff,
          diff,
        });

        const bought = yield* Tx.preview(Wrapped(wrapped).deposit(alice).pipe(Tx.value(50n)), {
          from: alice,
        });
        assert.deepStrictEqual(bought.changes, [ether(-50n), token(wrapped, 0n, 50n)]);
        const both = [
          Wrapped(wrapped).deposit(alice).pipe(Tx.value(50n)),
          Wrapped(wrapped).sell(20n),
        ];
        const { changes } = yield* Tx.preview(both, { from: alice });
        assert.deepStrictEqual(changes, [ether(-30n), token(wrapped, 0n, 30n)]);

        // the token is not the target: `Deposit` names it, as that of WETH does
        const buy = Desk(desk).buy(wrapped).pipe(Tx.value(50n));
        const found = yield* counted(Tx.preview(buy, { from: alice }));
        assert.deepStrictEqual(found.changes, [ether(-50n), token(wrapped, 0n, 50n)]);
        assert.deepStrictEqual(found.asked, TWICE);

        // no event at all: the token has to be named
        const taxed = yield* deploy(CompiledTaxed);
        const grant = Desk(desk).grant(taxed);
        const silent = yield* Tx.preview(grant, { from: alice });
        assert.deepStrictEqual([silent.changes, silent.unread], [[], []]);
        const named = yield* Tx.preview(grant, { from: alice, tokens: [taxed] });
        assert.deepStrictEqual(named.changes, [token(taxed, 0n, 50n)]);
      }),
  );

  it.effect("a token with a fee: what arrives, and not what its event says", () =>
    Effect.gen(function* () {
      const taxed = yield* deploy(CompiledTaxed);
      yield* send(alice, Taxed(taxed).mint(alice, 1_000n));
      const transfer = Taxed(taxed).transfer(bob, 100n);
      const given = yield* Tx.preview(transfer, { from: alice });
      assert.deepStrictEqual(given.changes, [token(taxed, 1_000n, 900n)]);
      // an account that is not the sender
      const got = yield* counted(Tx.preview(transfer, { from: alice, account: bob }));
      assert.deepStrictEqual(got.changes, [token(taxed, 0n, 90n)]);
      assert.deepStrictEqual(got.asked, ONCE);
    }),
  );

  it.effect("NFTs, by their id: given, got, and several of one id", () =>
    Effect.gen(function* () {
      const art = yield* deploy(CompiledNft);
      const items = yield* deploy(CompiledItems);
      yield* send(alice, Nft(art).mint(alice, 7n));
      const calls = [
        Nft(art).transferFrom(alice, bob, 7n),
        Nft(art).mint(alice, 8n),
        // minted and given: nothing is left of it
        Nft(art).mint(alice, 9n),
        Nft(art).transferFrom(alice, bob, 9n),
        Items(items).mint(alice, 4n, 5n),
        Items(items).mintBatch(alice, [1n, 2n, 3n], [1n, 20n, 0n]),
      ];
      const { changes, unread } = yield* Tx.preview(calls, { from: alice });
      // and the balance of the contract, a count of them, is no token
      assert.deepStrictEqual(changes, [
        nft(art, 7n, 1n, 0n),
        nft(art, 8n, 0n, 1n),
        nft(items, 4n, 0n, 5n),
        nft(items, 1n, 0n, 1n),
        nft(items, 2n, 0n, 20n),
      ]);
      assert.deepStrictEqual(unread, []);
      const received = yield* Tx.preview(calls, { from: alice, account: bob, metadata: true });
      assert.deepStrictEqual(received.changes, [
        { ...nft(art, 7n, 0n, 1n), symbol: "TNFT" },
        { ...nft(art, 9n, 0n, 1n), symbol: "TNFT" },
      ]);
    }),
  );

  it.effect("a token whose units are NFTs too: the amount and the id, however it logs them", () =>
    Effect.gen(function* () {
      const hybrid = yield* deploy(CompiledHybrid);
      const unit = 10n ** 18n;
      for (const both of [false, true]) {
        const { changes, unread } = yield* Tx.preview(Hybrid(hybrid).give(alice, 7n, unit, both), {
          from: alice,
        });
        assert.sameDeepMembers([...changes], [token(hybrid, 0n, unit), nft(hybrid, 7n, 0n, 1n)]);
        assert.deepStrictEqual(unread, []);
      }
    }),
  );

  it.effect("symbols and decimals, when they are asked for, in the same request", () =>
    Effect.gen(function* () {
      const { asset } = yield* deposit;
      const wrapped = yield* deploy(CompiledWrapped);
      const silent = yield* deploy(CompiledSilent);
      yield* send(alice, { to: silent, data: mint(alice, 10n) });
      const calls = [
        { to: asset, data: Token.transfer(bob, 1n) },
        Wrapped(wrapped).deposit(alice).pipe(Tx.value(50n)),
        {
          to: silent,
          data: Fn.nonpayable("transfer", { inputs: [Abi.address, Abi.uint256] })(bob, 1n),
        },
      ];
      const { changes, asked } = yield* counted(Tx.preview(calls, { from: alice, metadata: true }));
      assert.deepStrictEqual(changes.slice(1), [
        { ...token(asset, 1_000n, 999n), symbol: "TEST", decimals: 18 },
        // 32 bytes, as in a token older than the standard
        { ...token(wrapped, 0n, 50n), symbol: "WRAP", decimals: 18 },
        // a contract that says neither
        { ...token(silent, 10n, 9n), symbol: undefined, decimals: undefined },
      ]);
      assert.deepStrictEqual(asked, ONCE);
    }),
  );

  it.effect("a call that reverts fails as Tx.simulate does, and nothing more is asked", () =>
    Effect.gen(function* () {
      const { asset, vault } = yield* deposit;
      const calls = [
        { to: asset, data: Token.approve(vault, 501n) },
        { to: vault, data: Vault.deposit(501n, alice) },
      ] as const;
      const counting = Counting.make();
      const failure = yield* counting.provide(Effect.flip(Tx.preview(calls, { from: alice })));
      const simulated = yield* Effect.flip(
        Tx.simulate(calls, { from: alice, method: "simulateV1" }),
      );
      assert(failure._tag === "TxReverted");
      assert.strictEqual(failure.call, 1);
      assert.strictEqual(failure.reason._tag, "ERC4626ExceededMaxDeposit");
      assert.deepStrictEqual(failure, simulated);
      assert.strictEqual(counting.count("eth_simulateV1"), 1);
    }),
  );

  it.effect("a contract the calls create, and the nonce of the sender as it is", () =>
    Effect.gen(function* () {
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      const created = getContractAddress({ from: alice, nonce: BigInt(nonce) }).toLowerCase();
      const asset = created as Address.Address;
      const { changes } = yield* Tx.preview(
        [{ data: CompiledToken.creation }, { to: asset, data: Token.mint(alice, 5n) }],
        { from: alice, metadata: true },
      );
      assert.deepStrictEqual(changes, [{ ...token(asset, 0n, 5n), symbol: "TEST", decimals: 18 }]);
    }),
  );

  it.effect("a token that cannot be read is said, and takes nothing from the others", () =>
    Effect.gen(function* () {
      const { asset } = yield* deposit;
      const placed = Effect.fnUntraced(function* (last: number, code: Hex.Hex) {
        yield* Anvil.setCode(made(last), code);
        return made(last);
      });
      // called with no data, it emits Transfer(caller, 0). Else it does what `reads` does, at 0x2b
      const transferring = (reads: string): Hex.Hex =>
        `0x36602b575f337f${known.Transfer.slice(2)}5f5fa3005b${reads}`;
      const burns = yield* placed(1, transferring("602b56"));
      const writes = yield* placed(2, transferring("600160005500"));
      const reverts = yield* placed(3, transferring("5f5ffd"));
      const short = yield* placed(4, transferring("60015ff3"));
      const nobody = made(5);
      const hostile = [burns, writes, reverts, short];
      const calls = [
        ...hostile.map((to) => ({ to, data: "0x" as const })),
        { to: asset, data: Token.transfer(bob, 1n) },
      ];
      const { changes, unread } = yield* Tx.preview(calls, { from: alice, tokens: [nobody] });
      assert.deepStrictEqual(changes, [token(asset, 1_000n, 999n)]);
      assert.sameDeepMembers(
        [...unread],
        [nobody, ...hostile].map((address) => ({ token: address })),
      );
      // the target of a call that moved nothing for the account is not a token: nothing is said
      const plain = yield* Tx.preview({ to: bob, value: 1n }, { from: alice, account: bob });
      assert.deepStrictEqual(plain.unread, []);
      assert.deepStrictEqual(
        plain.changes.map(({ diff }) => diff),
        [1n],
      );
    }),
  );

  it.effect("a token that takes half a million gas is read, and forty that burn all are said", () =>
    Effect.gen(function* () {
      const [heavy, burning] = [made(11), made(12)];
      // counts down from 20,000, 26 gas each time, then returns 5
      yield* Anvil.setCode(heavy, "0x614e205b6001900380600357600560005260206000f3");
      const read = yield* Tx.preview({ to: bob, value: 1n }, { from: alice, tokens: [heavy] });
      assert.deepStrictEqual(read.unread, []);
      const many = Array.from({ length: 40 }, (_, index) => made(100 + index));
      yield* Effect.forEach(many, (address) => Anvil.setCode(address, "0x5b600056"));
      const failure = yield* Effect.flip(
        Tx.preview({ to: burning, data: "0x" }, { from: alice, tokens: many }),
      );
      assert(failure._tag === "TxUnsupported");
      assert.match(failure.message, /takes more gas than the node gives/);
    }),
  );

  it.effect("takes what is piped around it, and state that is pretended", () =>
    Effect.gen(function* () {
      const { asset } = yield* deposit;
      const nobody = made(9);
      const block = yield* Eth.blockNumber();
      yield* send(alice, { to: asset, data: Token.transfer(bob, 400n) });
      const pay = { to: asset, data: Token.transfer(bob, 1n) };
      const old = yield* Tx.preview(pay).pipe(
        Tx.from(alice),
        Call.block(block),
        holding(bob).provide,
      );
      const mine = yield* Tx.preview(pay).pipe(Call.block(block), holding(alice, bob).provide);
      assert.deepStrictEqual(mine.changes, old.changes);
      assert.deepStrictEqual(old.changes, [token(asset, 1_000n, 999n)]);
      const pretended = yield* Tx.preview({ to: bob, value: 3n }, { from: nobody }).pipe(
        Call.stateOverride({ [nobody]: { balance: 5n } }),
      );
      assert.deepStrictEqual(pretended.changes, [
        { _tag: "Ether", before: 5n, after: 2n, diff: -3n },
      ]);
      const nothing = yield* counted(Tx.preview([], { from: alice }));
      assert.deepStrictEqual(nothing, {
        results: [],
        gas: [],
        changes: [],
        approvals: [],
        unread: [],
        asked: [],
      });
    }),
  );

  it.effect("a token that returns nothing, as USDT does", () =>
    Effect.gen(function* () {
      const silent = yield* deploy(CompiledSilent);
      yield* send(alice, { to: silent, data: mint(alice, 10n) });
      const { results, changes } = yield* Tx.preview(Erc20(silent).transfer(bob, 4n), {
        from: alice,
      });
      assert.deepStrictEqual(results, [true]);
      assert.deepStrictEqual(changes, [token(silent, 10n, 6n)]);
    }),
  );

  it.effect("a node without eth_simulateV1 says so", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(Tx.preview({ to: bob, value: 1n }, { from: alice })).pipe(
        Refusing.over({ methods: ["eth_simulateV1"] }),
      );
      assert(failure._tag === "TxUnsupported");
      assert.strictEqual(failure.reason._tag, "Simulation");
      assert.match(
        failure.message,
        /^The calls cannot be previewed: the node does not serve eth_simulateV1/,
      );
    }),
  );

  it.effect("runs in the block that is pretended, given or piped around it", () =>
    Effect.gen(function* () {
      const at = yield* deploy(CompiledWindow);
      const head = yield* Eth.getBlockByNumber("latest", false);
      const blockOverride = { time: head!.timestamp + 600n, number: head!.number! + 50n };
      const look = { to: at, data: Window.look() };
      const given = yield* Tx.preview([look], { from: alice, blockOverride });
      assert.deepStrictEqual(given.results, [
        { number: blockOverride.number, time: blockOverride.time },
      ]);
      const piped = Tx.preview([look], { from: alice });
      assert.deepStrictEqual(yield* piped.pipe(Call.blockOverride(blockOverride)), given);
    }),
  );
});

anvil(
  "Tx.preview, since Glamsterdam",
  (it) => {
    it.effect("looks for the gas limits once, after the calls are read for the last time", () =>
      Effect.gen(function* () {
        const { asset, vault } = yield* deposit;
        yield* send(alice, { to: asset, data: Token.approve(vault, 100n) });
        const call = { to: vault, data: Vault.deposit(100n, alice) };
        const counting = Counting.make();
        // the token is in its events alone: it is read by a second request
        const preview = yield* counting.provide(Tx.preview(call, { from: alice }));
        assert.sameDeepMembers(
          [...preview.changes],
          [token(asset, 1_000n, 900n), token(vault, 0n, 100n)],
        );
        const sizes = counting.requests
          .filter(({ method }) => method === "eth_simulateV1")
          .map(({ params }) => (params as any)[0].blockStateCalls[0].calls.length);
        // a read before and a read after, twice. Then the call alone, with a limit
        assert.deepStrictEqual(sizes.slice(0, 2), [3, 3]);
        assert.isAbove(sizes.length, 2);
        assert.deepStrictEqual(new Set(sizes.slice(2)), new Set([1]));
        const { gas } = yield* Tx.simulate([call], { from: alice, method: "simulateV1" });
        assert.deepStrictEqual(preview.gas, gas);
      }),
    );
  },
  glamsterdam,
);
