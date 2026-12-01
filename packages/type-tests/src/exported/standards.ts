/**
 * The built-in contracts and `extend`, in a program that emits its declarations.
 *
 * It imports `Abi`, `Contract` and three of the standards. A function, a call, an event, an
 * error and an address are of modules it does not import. An extended contract is written as a
 * `Contract.Contract` of its functions, its events and its errors, and nothing is left of the
 * types that merged them. What a function of one's own gives for any contract is written too.
 */
import { Abi, type Contract, Erc20, Erc4626, Erc721 } from "@ethect/core";
import { Effect } from "effect";

// --- declared ---------------------------------------------------------------------
export const Token = Erc20.extend(
  Abi.parse([
    "function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)",
    "event Paused(address indexed by)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  ]),
);
export const MyVault = Erc4626.extend(
  Abi.fromJson([
    { type: "function", name: "harvest", stateMutability: "nonpayable", inputs: [], outputs: [] },
    { type: "error", name: "Paused", inputs: [] },
  ] as const),
);
export const Pool = Abi.parse(["function swap(uint256 amountIn) returns (uint256)"]).extend(Token);
// an overloaded name whose calls revert with the error of the extension
export const Nft = Erc721.extend(Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));
// a function of the same name, and an event of the same name with another shape
export const Usdt = Erc20.extend(
  Abi.parse([
    "function transfer(address to, uint256 value)",
    "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
  ]),
);
// a module is a contract
export const Shares = Pool.extend(Erc4626);

// the parts of a built-in contract
export const functions = Erc20.fn;
export const events = Erc4626.ev;
export const errors = Erc20.err;
export const bind = Erc20.at;
// `extend` of a built-in contract is the member of a contract: a program can export it as it is
export const extend = Erc4626.extend;
export const Transfer = Erc20.ev.Transfer;
export const overloaded = Erc721.fn.safeTransferFrom;

// --- used ---------------------------------------------------------------------------
// An address is what `at` takes: no module is imported for its type.
declare const USDC: Parameters<typeof Erc20.at>[0];
declare const me: typeof USDC;

export const usdc = Erc20.at(USDC);
export const vault = MyVault.at(USDC);
export const balance = usdc.balanceOf(me);
export const approval = usdc.approve(USDC, 1n);
export const deposit = vault.deposit(1n, me);
export const harvest = vault.harvest();
export const sent = Nft.at(USDC).safeTransferFrom(me, me, 1n);
export const sentWith = Nft.at(USDC)["safeTransferFrom(address,address,uint256,bytes)"](
  me,
  me,
  1n,
  "0x",
  { value: 1n },
);
export const insufficient = new Token.err.ERC20InsufficientBalance({
  sender: me,
  balance: 0n,
  needed: 1n,
});

// a read is an effect: what it fails with and what it needs are named too
export const caught = Token.at(USDC)
  .balanceOf(me)
  .pipe(Effect.catchTag("ERC20InsufficientBalance", (failure) => Effect.succeed(failure.needed)));
export const program = Effect.gen(function* () {
  const shares = yield* vault.balanceOf(me);
  return [usdc.approve(USDC, shares), vault.redeem(shares, me, me)] as const;
});

// --- functions of one's own over any contract ------------------------------------------
const Pausable = Abi.parse(["function pause()", "error EnforcedPause()"]);
// any contract, extended
export const pausable = <Fns, Evs, Errs>(contract: Contract.Contract<Fns, Evs, Errs>) =>
  contract.extend(Pausable);
// a contract, extended with any
export const withMore = <More extends Contract.Contract<any, any, any>>(more: More) =>
  Pausable.extend(more);
// a standard, extended with any
export const tokenWith = <More extends Contract.Contract<any, any, any>>(more: More) =>
  Erc20.extend(more);
// any with any
export const both = <Fns, Evs, Errs, More extends Contract.Contract<any, any, any>>(
  contract: Contract.Contract<Fns, Evs, Errs>,
  more: More,
) => contract.extend(more);

export const PausableToken = pausable(Token);
export const paused = tokenWith(Pausable).at(USDC).pause();
