import { Abi, Address, Contract, Erc20 } from "@ethect/core";

/** What the page shows of a token, and what it needs to count it. */
export interface Token {
  readonly address: Address.Address;
  readonly symbol: string;
  readonly decimals: number;
  /** Ether: swapped as the wrapped token at `address`, wrapped and unwrapped on the way. */
  readonly native?: true;
}

export const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");

/** The tokens of the page. */
export const TOKENS: ReadonlyArray<Token> = [
  { symbol: "ETH", decimals: 18, address: WETH, native: true },
  { symbol: "WETH", decimals: 18, address: WETH },
  {
    symbol: "USDC",
    decimals: 6,
    address: Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
  },
  {
    symbol: "USDT",
    decimals: 6,
    address: Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7"),
  },
  {
    symbol: "DAI",
    decimals: 18,
    address: Address.makeUnsafe("0x6B175474E89094C44Da98b954EedeAC495271d0F"),
  },
];

// Uniswap on Ethereum: https://docs.uniswap.org/contracts/v3/reference/deployments
export const PERMIT2 = Address.makeUnsafe("0x000000000022D473030F116dDEE9F6B43aC78BA3");
export const QUOTER = Address.makeUnsafe("0x61fFE014bA17989E743c5F6cB21bF9697530B21e");
export const ROUTER = Address.makeUnsafe("0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af");

// Until `Erc20` reads the `approve` of USDT, which answers nothing.
export const AnyToken = Contract.extend(
  Erc20,
  Abi.parse(["function approve(address spender, uint256 value)"]),
);

export const Weth = Contract.extend(
  Erc20,
  Abi.parse(["function deposit() payable", "function withdraw(uint256 wad)"]),
);

// QuoterV2 runs the swap and undoes it: said to leave nothing behind, a quote is a read.
export const Quoter = Contract.rules(
  Abi.parse([
    "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
  ]),
  { quoteExactInput: { sideEffects: false, gas: 1_000_000n } },
);

export const Permit2 = Abi.parse([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "error AllowanceExpired(uint256 deadline)",
  "error InsufficientAllowance(uint256 amount)",
  "error SignatureExpired(uint256 signatureDeadline)",
  "error InvalidNonce()",
  "error InvalidSigner()",
]);

// The router reverts with its own errors, and with those of Permit2.
export const Router = Contract.extend(
  Permit2,
  Abi.parse([
    "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
    "error ExecutionFailed(uint256 commandIndex, bytes message)",
    "error TransactionDeadlinePassed()",
    "error V3TooLittleReceived()",
    "error InsufficientETH()",
  ]),
);
