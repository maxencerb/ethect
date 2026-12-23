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
  "0x6080604052348015600f57600080fd5b506102658061001f6000396000f3fe608060405234801561001057600080fd5b50600436106100365760003560e01c8063664e97041461003b5780638c00bf6b14610055575b600080fd5b610043610068565b60405190815260200160405180910390f35b610043610063366004610142565b610080565b61007d6301e1338066d529ae9e860000610243565b81565b60006100976301e1338066d529ae9e860000610243565b9392505050565b60405160a0810167ffffffffffffffff811182821017156100cf57634e487b7160e01b600052604160045260246000fd5b60405290565b60405160c0810167ffffffffffffffff811182821017156100cf57634e487b7160e01b600052604160045260246000fd5b80356001600160a01b038116811461011d57600080fd5b919050565b80356fffffffffffffffffffffffffffffffff8116811461011d57600080fd5b60008082840361016081121561015757600080fd5b60a081121561016557600080fd5b61016d61009e565b61017685610106565b815261018460208601610106565b602082015261019560408601610106565b60408201526101a660608601610106565b606082015260808581013590820152925060c0609f19820112156101c957600080fd5b506101d26100d5565b6101de60a08501610122565b81526101ec60c08501610122565b60208201526101fd60e08501610122565b604082015261020f6101008501610122565b60608201526102216101208501610122565b60808201526102336101408501610122565b60a0820152809150509250929050565b60008261026057634e487b7160e01b600052601260045260246000fd5b50049056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063664e97041461003b5780638c00bf6b14610055575b600080fd5b610043610068565b60405190815260200160405180910390f35b610043610063366004610142565b610080565b61007d6301e1338066d529ae9e860000610243565b81565b60006100976301e1338066d529ae9e860000610243565b9392505050565b60405160a0810167ffffffffffffffff811182821017156100cf57634e487b7160e01b600052604160045260246000fd5b60405290565b60405160c0810167ffffffffffffffff811182821017156100cf57634e487b7160e01b600052604160045260246000fd5b80356001600160a01b038116811461011d57600080fd5b919050565b80356fffffffffffffffffffffffffffffffff8116811461011d57600080fd5b60008082840361016081121561015757600080fd5b60a081121561016557600080fd5b61016d61009e565b61017685610106565b815261018460208601610106565b602082015261019560408601610106565b60408201526101a660608601610106565b606082015260808581013590820152925060c0609f19820112156101c957600080fd5b506101d26100d5565b6101de60a08501610122565b81526101ec60c08501610122565b60208201526101fd60e08501610122565b604082015261020f6101008501610122565b60608201526102216101208501610122565b60808201526102336101408501610122565b60a0820152809150509250929050565b60008261026057634e487b7160e01b600052601260045260246000fd5b50049056";
