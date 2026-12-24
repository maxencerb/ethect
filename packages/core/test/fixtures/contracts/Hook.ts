// Written by scripts/bytecode.ts from contracts/test/Hook.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "constructor",
    "inputs": [
      {
        "name": "last",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "origin",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "sender",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "manager",
        "type": "address",
        "internalType": "address"
      }
    ],
    "stateMutability": "payable"
  },
  {
    "type": "error",
    "name": "ManagerIsZero",
    "inputs": []
  },
  {
    "type": "error",
    "name": "WrongAddress",
    "inputs": [
      {
        "name": "at",
        "type": "address",
        "internalType": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "WrongOrigin",
    "inputs": [
      {
        "name": "origin",
        "type": "address",
        "internalType": "address"
      }
    ]
  },
  {
    "type": "error",
    "name": "WrongSender",
    "inputs": [
      {
        "name": "sender",
        "type": "address",
        "internalType": "address"
      }
    ]
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080604052604051610164380380610164833981016040819052610022916100f1565b600f301660ff85161461004f5760405163d7cfd41560e01b81523060048201526024015b60405180910390fd5b326001600160a01b0384161461007a57604051634532208760e01b8152326004820152602401610046565b336001600160a01b038316146100a5576040516343b9147560e01b8152336004820152602401610046565b6001600160a01b0381166100cc57604051639c774ebf60e01b815260040160405180910390fd5b5050505061014d565b80516001600160a01b03811681146100ec57600080fd5b919050565b6000806000806080858703121561010757600080fd5b845160ff8116811461011857600080fd5b9350610126602086016100d5565b9250610134604086016100d5565b9150610142606086016100d5565b905092959194509250565b60098061015b6000396000f3fe6080604052600080fd";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080604052600080fd";
