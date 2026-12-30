// Written by scripts/bytecode.ts from contracts/test/Notes.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "file",
    "inputs": [
      {
        "name": "what",
        "type": "bytes32",
        "internalType": "bytes32"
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
    "name": "Filed",
    "inputs": [
      {
        "name": "usr",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "what",
        "type": "bytes32",
        "indexed": true,
        "internalType": "bytes32"
      },
      {
        "name": "value",
        "type": "uint256",
        "indexed": true,
        "internalType": "uint256"
      }
    ],
    "anonymous": false
  },
  {
    "type": "event",
    "name": "LogNote",
    "inputs": [
      {
        "name": "sig",
        "type": "bytes4",
        "indexed": true,
        "internalType": "bytes4"
      },
      {
        "name": "usr",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "arg1",
        "type": "bytes32",
        "indexed": true,
        "internalType": "bytes32"
      },
      {
        "name": "arg2",
        "type": "bytes32",
        "indexed": true,
        "internalType": "bytes32"
      },
      {
        "name": "data",
        "type": "bytes",
        "indexed": false,
        "internalType": "bytes"
      }
    ],
    "anonymous": true
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080604052348015600f57600080fd5b5060fe8061001e6000396000f3fe6080604052348015600f57600080fd5b506004361060285760003560e01c806329ae811414602d575b600080fd5b603c603836600460ae565b603e565b005b8060001b82336001600160a01b03166000356001600160e01b0319166001600160e01b031916600036604051607392919060cf565b60405180910390a46040518190839033907f5a27b2d1c78c11694f7112294567c7049224e76194d6bd0c145e170a7769229490600090a45050565b6000806040838503121560c057600080fd5b50508035926020909101359150565b60208152816020820152818360408301376000818301604090810191909152601f909201601f1916010191905056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080604052348015600f57600080fd5b506004361060285760003560e01c806329ae811414602d575b600080fd5b603c603836600460ae565b603e565b005b8060001b82336001600160a01b03166000356001600160e01b0319166001600160e01b031916600036604051607392919060cf565b60405180910390a46040518190839033907f5a27b2d1c78c11694f7112294567c7049224e76194d6bd0c145e170a7769229490600090a45050565b6000806040838503121560c057600080fd5b50508035926020909101359150565b60208152816020820152818360408301376000818301604090810191909152601f909201601f1916010191905056";
