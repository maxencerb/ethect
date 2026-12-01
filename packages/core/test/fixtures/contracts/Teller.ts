// Written by scripts/bytecode.ts from contracts/test/Teller.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "codeSize",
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
    "name": "refund",
    "inputs": [],
    "outputs": [],
    "stateMutability": "payable"
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080604052348015600f57600080fd5b50608180601d6000396000f3fe60806040526004361060265760003560e01c80630434a44d14602b578063590e1ae314604b575b600080fd5b348015603657600080fd5b50333b60405190815260200160405180910390f35b60516053565b005b60405133903480156108fc02916000818181858888f19350505050158015607e573d6000803e3d6000fd5b5056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x60806040526004361060265760003560e01c80630434a44d14602b578063590e1ae314604b575b600080fd5b348015603657600080fd5b50333b60405190815260200160405180910390f35b60516053565b005b60405133903480156108fc02916000818181858888f19350505050158015607e573d6000803e3d6000fd5b5056";
