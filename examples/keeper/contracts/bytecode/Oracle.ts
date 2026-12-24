// Written by scripts/bytecode.ts from contracts/Oracle.sol. Do not edit: change the source and run it again.
import type { Hex } from "@ethect/core";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "constructor",
    "inputs": [
      {
        "name": "price_",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "price",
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
    "name": "set",
    "inputs": [
      {
        "name": "price_",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x608034604b57601f60cc38819003918201601f19168301916001600160401b03831184841017605057808492602094604052833981010312604b57516000556040516065908160678239f35b600080fd5b634e487b7160e01b600052604160045260246000fdfe6080806040526004361015601257600080fd5b60003560e01c806360fe47b114604e5763a035b1fe14603057600080fd5b3460495760003660031901126049576020906000548152f35b600080fd5b34604957602036600319011260495760043560005500";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080806040526004361015601257600080fd5b60003560e01c806360fe47b114604e5763a035b1fe14603057600080fd5b3460495760003660031901126049576020906000548152f35b600080fd5b34604957602036600319011260495760043560005500";
