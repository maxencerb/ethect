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
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "mint",
    "inputs": [
      {
        "name": "to",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "value",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "event",
    "name": "Transfer",
    "inputs": [
      {
        "name": "from",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "to",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "value",
        "type": "uint256",
        "indexed": false,
        "internalType": "uint256"
      }
    ],
    "anonymous": false
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080806040523460155761010f908161001b8239f35b600080fdfe608080604052600436101561001357600080fd5b60003560e01c90816340c10f191461007457506370a082311461003557600080fd5b3461006f57602036600319011261006f576001600160a01b036100566100f9565b1660005260006020526020604060002054604051908152f35b600080fd5b3461006f57604036600319011261006f5761008d6100f9565b6024359060018060a01b03169182600052600060205260406000208054918383018093116100e3576000937fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef93602093558152a3005b634e487b7160e01b600052601160045260246000fd5b600435906001600160a01b038216820361006f5756";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x608080604052600436101561001357600080fd5b60003560e01c90816340c10f191461007457506370a082311461003557600080fd5b3461006f57602036600319011261006f576001600160a01b036100566100f9565b1660005260006020526020604060002054604051908152f35b600080fd5b3461006f57604036600319011261006f5761008d6100f9565b6024359060018060a01b03169182600052600060205260406000208054918383018093116100e3576000937fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef93602093558152a3005b634e487b7160e01b600052601160045260246000fd5b600435906001600160a01b038216820361006f5756";
