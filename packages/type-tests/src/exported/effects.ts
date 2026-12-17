/**
 * Reads as effects, and their options piped by their word. A contract at an address reads with
 * `yield*`; `Call.block`, `Call.from` and the others hold for every read inside what they are
 * piped on; `Call.all` takes the same words as its second argument. The examples of the design
 * "Calls as effects", in a program that emits its declarations.
 */
import { type Address, Call, Erc20, Erc4626, type Fn, type Hex, Transport, Tx } from "@ethect/core";
import { base } from "@ethect/core/chains";
import type { Receipt } from "@ethect/core/rpc";
import { Effect } from "effect";
import { expectType, type Same } from "../assert.js";
import { Nft } from "./bound.js";

declare const USDC: Address.Address;
declare const VAULT: Address.Address;
declare const NFT: Address.Address;
declare const me: Address.Address;
declare const friend: Address.Address;
declare const amount: bigint;
declare const calldata: Hex.Hex;
declare const holders: ReadonlyArray<Address.Address>;

// a read, a read at a block, a send and a send of several
export const proposed = Effect.gen(function* () {
  const usdc = Erc20(USDC);

  const balance = yield* usdc.balanceOf(me);

  const before = yield* usdc.balanceOf(me).pipe(Call.block(21_000_000n));

  const receipt = yield* usdc.transfer(friend, amount).pipe(Tx.send);

  const receipts = yield* Tx.send(
    [usdc.approve(VAULT, amount), Erc4626(VAULT).deposit(amount, me)],
    { confirmations: "finalized" },
  );
  expectType<Same<typeof balance, bigint>>();
  expectType<Same<typeof before, bigint>>();
  expectType<Same<typeof receipt, Receipt.Receipt>>();
  expectType<Same<typeof receipts, ReadonlyArray<Receipt.Receipt>>>();
  return { balance, before, receipt, receipts };
});

// a read is an effect like any other: mapped, retried, caught by the tag of its error
export const reads = Effect.gen(function* () {
  // The contract at an address. Nothing is asked yet.
  const usdc = Erc20(USDC);

  // A read is an effect: yield* runs it.
  const balance = yield* usdc.balanceOf(me); // bigint
  const symbol = yield* Erc20(USDC).symbol(); // string

  // It is an effect like any other.
  const dollars = yield* usdc.balanceOf(me).pipe(
    Effect.map((units) => units / 1_000_000n),
    Effect.retry({ times: 2 }),
    Effect.timeout("5 seconds"),
  );

  // A revert with an error the function declares is a failure with its tag.
  const owner = yield* Nft(NFT)
    .ownerOf(1n)
    .pipe(Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(undefined)));

  // Raw bytes at an address are a call too: it gives the bytes returned.
  const bytes = yield* Call.raw({ to: USDC, data: calldata });

  // So is the state of the chain.
  const head = yield* Call.blockNumber; // bigint
  expectType<Same<typeof head, bigint>>();
  expectType<Same<typeof balance, bigint>>();
  expectType<Same<typeof symbol, string>>();
  expectType<Same<typeof dollars, bigint>>();
  expectType<Same<typeof owner, Address.Address | undefined>>();
  expectType<Same<typeof bytes, Hex.Hex>>();
  return { balance, symbol, dollars, owner, bytes, head };
});

// every option of a read, piped by its word
export const readOptions = Effect.gen(function* () {
  const usdc = Erc20(USDC);

  // At a block: a number, a tag or a hash.
  const before = yield* usdc.balanceOf(me).pipe(Call.block(21_000_000n));
  const settled = yield* usdc.balanceOf(me).pipe(Call.block("finalized"));

  // As another sender, with a gas limit, on a state that is not the chain's.
  const shares = yield* Erc4626(VAULT)
    .previewDeposit(amount)
    .pipe(
      Call.from(me),
      Call.gas(500_000n),
      Call.stateOverride({ [USDC]: { balance: 10n ** 18n } }),
      Call.blockOverride({ time: 1_800_000_000n }),
    );

  // Out of the multicall: an eth_call of its own.
  const supply = yield* usdc.totalSupply().pipe(Call.unbatched);

  // On another chain of the app.
  const onBase = yield* usdc.balanceOf(me).pipe(Transport.on(base));
  return { before, settled, shares, supply, onBase };
});

// an option holds for every read inside what it is piped on: here a whole program reads at one block
export const position = Effect.gen(function* () {
  const vault = Erc4626(VAULT);
  const shares = yield* vault.balanceOf(me);
  const assets = yield* vault.convertToAssets(shares);
  return { shares, assets };
}).pipe(Call.block("finalized"));

// several reads at once: a tuple, a record, each with its own outcome, or merged by the reader
export const several = Effect.gen(function* () {
  const usdc = Erc20(USDC);

  // One eth_call, one block. A tuple gives a tuple.
  // The state of the chain is a call too.
  const [name, decimals, mine, block] = yield* Call.all([
    usdc.name(),
    usdc.decimals(),
    usdc.balanceOf(me),
    Call.blockNumber,
  ]);

  // A record gives a record. Options are the second argument,
  const token = yield* Call.all(
    { symbol: usdc.symbol(), supply: usdc.totalSupply() },
    { block: 21_000_000n },
  );
  // or piped: the same words.
  const same = yield* Call.all({ symbol: usdc.symbol(), supply: usdc.totalSupply() }).pipe(
    Call.block(21_000_000n),
  );

  // Each call with its own outcome: one that reverts fails nothing.
  const [first, second] = yield* Call.all([usdc.balanceOf(me), Nft(NFT).ownerOf(1n)], {
    mode: "result",
  });

  // Reads run together are merged into one eth_call by the reader.
  const balances = yield* Effect.all(
    holders.map((holder) => usdc.balanceOf(holder)),
    { concurrency: "unbounded" },
  );
  expectType<Same<typeof name, string>>();
  expectType<Same<typeof decimals, number>>();
  expectType<Same<typeof mine, bigint>>();
  expectType<Same<typeof block, bigint>>();
  expectType<Same<typeof token, { readonly symbol: string; readonly supply: bigint }>>();
  expectType<Same<typeof same, typeof token>>();
  expectType<Same<typeof balances, Array<bigint>>>();
  return { name, decimals, mine, block, token, first, second, balances };
});

// an option, in its two places: the second argument of the verb, or piped
export const twoPlaces = Effect.gen(function* () {
  const usdc = Erc20(USDC);
  const token = { symbol: usdc.symbol(), supply: usdc.totalSupply() };
  const calls = [usdc.approve(VAULT, amount), Erc4626(VAULT).deposit(amount, me)] as const;
  // As the second argument of the verb.
  yield* Call.all(token, { block: 21_000_000n });
  yield* Tx.send(calls, { batch: "atomic", confirmations: "finalized" });

  // Piped: the same words.
  yield* Call.all(token).pipe(Call.block(21_000_000n));
  yield* Tx.send(calls).pipe(Tx.batch("atomic"), Tx.confirmations("finalized"));

  // A read run alone has no verb: its options are piped.
  yield* usdc.balanceOf(me).pipe(Call.block(21_000_000n), Call.from(friend));

  // Said in both places: the argument wins. Here 2.
  yield* Tx.send(calls, { confirmations: 2 }).pipe(Tx.confirmations("finalized"));
});

// --- each exported on its own: none of them is `any` -------------------------------
/** The read effect: still the data it was made of, so `Call.all` takes it. */
export const read = Erc20(USDC).balanceOf(me);
expectType<Same<typeof read, Call.Read<bigint>>>();
expectType<Same<Effect.Success<typeof read>, bigint>>();
expectType<Same<Effect.Error<typeof read>, Call.Error>>();
expectType<Same<Effect.Services<typeof read>, Transport.Transport | Call.Reader>>();

/** As data: a read is a `Call.View`. */
export const view: Call.View<bigint> = read;
expectType<Same<typeof view.to, Address.Address>>();
expectType<Same<typeof view.data, Fn.Data<bigint, never, "view" | "pure">>>();

/** Raw bytes, read as bytes. */
export const rawRead = Call.raw({ to: USDC, data: calldata });
expectType<Same<typeof rawRead, Call.RawRead>>();
expectType<Same<Effect.Success<typeof rawRead>, Hex.Hex>>();
expectType<Same<Effect.Services<typeof rawRead>, Call.Reader | Transport.Transport>>();

/** The state of the chain is a read too. */
export const height = Call.blockNumber;
expectType<Same<typeof height, Call.Read<bigint>>>();
expectType<Same<Effect.Services<typeof height>, Transport.Transport | Call.Reader>>();

/** Each option piped: the effect keeps what it gives, fails with and needs. */
type Piped = Effect.Effect<bigint, Call.Error, Call.Reader | Transport.Transport>;
export const atBlock = read.pipe(Call.block(21_000_000n));
export const asSender = read.pipe(Call.from(me));
export const withGas = read.pipe(Call.gas(500_000n));
export const overridden = read.pipe(Call.stateOverride({ [USDC]: { balance: 1n } }));
export const blockOverridden = read.pipe(Call.blockOverride({ time: 1n }));
export const unbatched = read.pipe(Call.unbatched);
expectType<Same<typeof atBlock, Piped>>();
expectType<Same<typeof asSender, Piped>>();
expectType<Same<typeof withGas, Piped>>();
expectType<Same<typeof overridden, Piped>>();
expectType<Same<typeof blockOverridden, Piped>>();
expectType<Same<typeof unbatched, Piped>>();
