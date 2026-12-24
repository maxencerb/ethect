// Written by scripts/bytecode.ts from contracts/OddTokens.sol. Do not edit: change the source and run it again.
import type { Hex } from "@ethect/core";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "balanceOf",
    "inputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "address"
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
  },
  {
    "type": "function",
    "name": "decimals",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "symbol",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "bytes32",
        "internalType": "bytes32"
      }
    ],
    "stateMutability": "view"
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080806040523460135760ca908160198239f35b600080fdfe6080806040526004361015601257600080fd5b60003560e01c908163313ce5671460b25750806370a08231146064576395d89b4114603c57600080fd5b34605f576000366003190112605f576040516514105554d15160d21b8152602090f35b600080fd5b34605f576020366003190112605f576004356001600160a01b03811603605f5760405162461bcd60e51b81526020600482015260066024820152651c185d5cd95960d21b6044820152606490fd5b34605f576000366003190112605f5780601260209252f3";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080806040526004361015601257600080fd5b60003560e01c908163313ce5671460b25750806370a08231146064576395d89b4114603c57600080fd5b34605f576000366003190112605f576040516514105554d15160d21b8152602090f35b600080fd5b34605f576020366003190112605f576004356001600160a01b03811603605f5760405162461bcd60e51b81526020600482015260066024820152651c185d5cd95960d21b6044820152606490fd5b34605f576000366003190112605f5780601260209252f3";
