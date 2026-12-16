/**
 * The built-in contracts and `Contract.extend`, in a program that emits its declarations.
 *
 * It imports `Abi`, `Call`, `Contract`, `Tx` and three of the standards. A function, its data,
 * an event, an error and an address are of modules it does not import. An extended contract is
 * written as the record of its definitions, and nothing is left of the types that merged them.
 * What a function of one's own gives for any contract is written too.
 */
import { Abi, Call, Contract, Erc20, Erc4626, Erc721, Tx } from "@ethect/core";
import { Effect } from "effect";

// --- declared ---------------------------------------------------------------------
export const Token = Contract.extend(
  Erc20,
  Abi.parse([
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
    "event Paused(address indexed by)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);
export const MyVault = Contract.extend(
  Erc4626,
  Abi.fromJson([
    { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    { type: "error", name: "Paused", inputs: [] },
  ] as const),
);
export const Pool = Contract.extend(
  Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]),
  Token,
);
// an overloaded name whose data reverts with the error of the extension
export const Nft = Contract.extend(
  Erc721,
  Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]),
);
// a function of the same name, and an event of the same name with another shape
export const Usdt = Contract.extend(
  Erc20,
  Abi.parse([
    "function transfer(address to, uint256 value)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
  ]),
);
// a module is a contract
export const Shares = Contract.extend(Pool, Erc4626);

// the definitions of a built-in contract, each its own export
export const transfer = Erc20.transfer;
export const Transfer = Erc20.Transfer;
export const deposit = Erc4626.deposit;
export const overloaded = Erc721.safeTransferFrom;
export const withData = Erc721["safeTransferFrom(address,address,uint256,bytes)"];

// --- used ---------------------------------------------------------------------------
// An address is what a call's `to` takes: no module is imported for its type.
declare const USDC: Call.View["to"];
declare const me: typeof USDC;

export const balance = { to: USDC, data: Erc20.balanceOf(me) };
export const approval = { to: USDC, data: Erc20.approve(USDC, 1n) };
export const depositing = { to: USDC, data: MyVault.deposit(1n, me) };
export const harvest = { to: USDC, data: MyVault.harvest() };
export const sent = Tx.send({ to: USDC, data: Nft.safeTransferFrom(me, me, 1n) });
export const sentWith = Tx.send({
  to: USDC,
  data: Nft["safeTransferFrom(address,address,uint256,bytes)"](me, me, 1n, "0x"),
  value: 1n,
});
export const insufficient = new Token.ERC20InsufficientBalance({
  sender: me,
  balance: 0n,
  needed: 1n,
});

// a read is an effect: what it fails with and what it needs are named too
export const caught = Token(USDC)
  .balanceOf(me)
  .pipe(Effect.catchTag("ERC20InsufficientBalance", (failure) => Effect.succeed(failure.needed)));
export const program = Effect.gen(function* () {
  const shares = yield* MyVault(USDC).balanceOf(me);
  return [Erc20(USDC).approve(USDC, shares), MyVault(USDC).redeem(shares, me, me)] as const;
});
// a standard at an address, and an extended one
export const usdc = Erc20(USDC);
export const vault = MyVault(USDC);
export const nft = Erc721(USDC);
export const settled = Erc4626(USDC).totalAssets().pipe(Call.block("finalized"));
export const sentBound = MyVault(USDC).harvest().pipe(Tx.send);

// --- functions of one's own over any contract ------------------------------------------
const Pausable = Abi.parse(["function pause()", "error EnforcedPause()"]);
// any contract, extended
export const pausable = <const C extends Contract.Any>(contract: C) =>
  Contract.extend(contract, Pausable);
// a contract, extended with any
export const withMore = <const More extends Contract.Any>(more: More) =>
  Contract.extend(Pausable, more);
// a standard, extended with any
export const tokenWith = <const More extends Contract.Any>(more: More) =>
  Contract.extend(Erc20, more);
// any with any
export const both = <const C extends Contract.Any, const More extends Contract.Any>(
  contract: C,
  more: More,
) => Contract.extend(contract, more);

export const PausableToken = pausable(Token);
export const paused = { to: USDC, data: tokenWith(Pausable).pause() };
