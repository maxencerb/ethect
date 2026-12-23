import { Abi, Contract, Erc20 } from "@ethect/core";

// USDT returns nothing from `approve`, where the standard says a boolean. Declared without a
// result, the function reads either. A token that refuses reverts.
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
