// Written by scripts/bytecode.ts from contracts/test/Window.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "burn",
    "inputs": [],
    "outputs": [],
    "stateMutability": "pure"
  },
  {
    "type": "function",
    "name": "enter",
    "inputs": [
      {
        "name": "closedAt",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "enterFirst",
    "inputs": [],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "entered",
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
    "name": "look",
    "inputs": [],
    "outputs": [
      {
        "name": "number",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "time",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "refuse",
    "inputs": [],
    "outputs": [],
    "stateMutability": "pure"
  },
  {
    "type": "error",
    "name": "Closed",
    "inputs": [
      {
        "name": "number",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "time",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "baseFee",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "recipient",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "randomness",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "gasLimit",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "price",
        "type": "uint256",
        "internalType": "uint256"
      }
    ]
  },
  {
    "type": "error",
    "name": "Taken",
    "inputs": []
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080604052348015600f57600080fd5b506101988061001f6000396000f3fe608060405234801561001057600080fd5b50600436106100625760003560e01c806344df8e70146100675780634e9cdeb91461006e57806362c69b80146100765780636c050eae1461007e578063a59f3e0c14610096578063a77f05e9146100a9575b600080fd5b61006cfe5b005b61006c6100c0565b61006c600080fd5b60408051438152426020820152015b60405180910390f35b61006c6100a4366004610158565b6100f7565b6100b260005481565b60405190815260200161008d565b600054156100e157604051633d90016760e11b815260040160405180910390fd5b6000805490806100f083610171565b9190505550565b80420361014157604051637d3d582f60e01b81524360048201524260248201524860448201524160648201524460848201524560a48201523a60c482015260e40160405180910390fd5b60008054908061015083610171565b919050555050565b60006020828403121561016a57600080fd5b5035919050565b60006001820161019157634e487b7160e01b600052601160045260246000fd5b506001019056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x608060405234801561001057600080fd5b50600436106100625760003560e01c806344df8e70146100675780634e9cdeb91461006e57806362c69b80146100765780636c050eae1461007e578063a59f3e0c14610096578063a77f05e9146100a9575b600080fd5b61006cfe5b005b61006c6100c0565b61006c600080fd5b60408051438152426020820152015b60405180910390f35b61006c6100a4366004610158565b6100f7565b6100b260005481565b60405190815260200161008d565b600054156100e157604051633d90016760e11b815260040160405180910390fd5b6000805490806100f083610171565b9190505550565b80420361014157604051637d3d582f60e01b81524360048201524260248201524860448201524160648201524460848201524560a48201523a60c482015260e40160405180910390fd5b60008054908061015083610171565b919050555050565b60006020828403121561016a57600080fd5b5035919050565b60006001820161019157634e487b7160e01b600052601160045260246000fd5b506001019056";
