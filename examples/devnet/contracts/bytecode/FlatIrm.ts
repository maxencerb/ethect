// Written by scripts/bytecode.ts from contracts/Morpho.sol. Do not edit: change the source and run it again.
import type { Hex } from "@ethect/core";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "RATE",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "borrowRateView",
    "inputs": [
      {
        "name": "",
        "type": "tuple",
        "internalType": "struct MarketParams",
        "components": [
          {
            "name": "loanToken",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "collateralToken",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "oracle",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "irm",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "lltv",
            "type": "uint256",
            "internalType": "uint256"
          }
        ]
      },
      {
        "name": "",
        "type": "tuple",
        "internalType": "struct Market",
        "components": [
          {
            "name": "totalSupplyAssets",
            "type": "uint128",
            "internalType": "uint128"
          },
          {
            "name": "totalSupplyShares",
            "type": "uint128",
            "internalType": "uint128"
          },
          {
            "name": "totalBorrowAssets",
            "type": "uint128",
            "internalType": "uint128"
          },
          {
            "name": "totalBorrowShares",
            "type": "uint128",
            "internalType": "uint128"
          },
          {
            "name": "lastUpdate",
            "type": "uint128",
            "internalType": "uint128"
          },
          {
            "name": "fee",
            "type": "uint128",
            "internalType": "uint128"
          }
        ]
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "pure"
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x608080604052346015576101d1908161001b8239f35b600080fdfe6080604052600436101561001257600080fd5b60003560e01c8063664e9704146101b157638c00bf6b1461003257600080fd5b3461019657366003190161016081126101965760a0136101965760405160a0810181811067ffffffffffffffff82111761019b576040526004356001600160a01b03811681036101965781526024356001600160a01b03811681036101965760208201526044356001600160a01b03811681036101965760408201526064356001600160a01b0381168103610196576060820152608060843591015260c060a3193601126101965760405160c0810181811067ffffffffffffffff82111761019b5760405260a4356001600160801b038116810361019657815260c4356001600160801b038116810361019657602082015260e4356001600160801b0381168103610196576040820152610104356001600160801b0381168103610196576060820152610124356001600160801b038116810361019657608082015261014435906001600160801b03821682036101965760a0015260206371672e7f604051908152f35b600080fd5b634e487b7160e01b600052604160045260246000fd5b346101965760003660031901126101965760206371672e7f604051908152f3";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080604052600436101561001257600080fd5b60003560e01c8063664e9704146101b157638c00bf6b1461003257600080fd5b3461019657366003190161016081126101965760a0136101965760405160a0810181811067ffffffffffffffff82111761019b576040526004356001600160a01b03811681036101965781526024356001600160a01b03811681036101965760208201526044356001600160a01b03811681036101965760408201526064356001600160a01b0381168103610196576060820152608060843591015260c060a3193601126101965760405160c0810181811067ffffffffffffffff82111761019b5760405260a4356001600160801b038116810361019657815260c4356001600160801b038116810361019657602082015260e4356001600160801b0381168103610196576040820152610104356001600160801b0381168103610196576060820152610124356001600160801b038116810361019657608082015261014435906001600160801b03821682036101965760a0015260206371672e7f604051908152f35b600080fd5b634e487b7160e01b600052604160045260246000fd5b346101965760003660031901126101965760206371672e7f604051908152f3";
