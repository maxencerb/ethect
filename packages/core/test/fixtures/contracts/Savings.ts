// Written by scripts/bytecode.ts from contracts/test/Savings.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "constructor",
    "inputs": [
      {
        "name": "cap_",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "payable"
  },
  {
    "type": "function",
    "name": "cap",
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
    "name": "raise",
    "inputs": [
      {
        "name": "to",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "error",
    "name": "CapIsZero",
    "inputs": []
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x608060405260405160e438038060e4833981016040819052601e916045565b80600003603e57604051635a3c0e8760e01b815260040160405180910390fd5b600055605d565b600060208284031215605657600080fd5b5051919050565b607a80606a6000396000f3fe6080604052348015600f57600080fd5b506004361060315760003560e01c80624f4803146036578063355274ea146048575b600080fd5b604660413660046062565b600055565b005b605060005481565b60405190815260200160405180910390f35b600060208284031215607357600080fd5b503591905056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080604052348015600f57600080fd5b506004361060315760003560e01c80624f4803146036578063355274ea146048575b600080fd5b604660413660046062565b600055565b005b605060005481565b60405190815260200160405180910390f35b600060208284031215607357600080fd5b503591905056";
