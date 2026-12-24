// Written by scripts/bytecode.ts from contracts/test/Savings.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "receive",
    "stateMutability": "payable"
  },
  {
    "type": "function",
    "name": "deposit",
    "inputs": [],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "deposits",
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
    "name": "history",
    "inputs": [
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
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
    "name": "settled",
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
    "name": "settlements",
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
    "name": "withdraw",
    "inputs": [],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "event",
    "name": "Received",
    "inputs": [
      {
        "name": "sender",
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
  "0x6080604052348015600f57600080fd5b506102238061001f6000396000f3fe6080604052600436106100595760003560e01c8063323a5e0b1461009a5780633ccfd60b146100c25780638f775839146100d9578063a7a38f0b146100ef578063d0e30db01461010f578063d3be603b1461012457600080fd5b366100955760405134815233907f88a5966d370b9919b20f3e2c13ff65706f196a4e32cc2c12bf57088f885258749060200160405180910390a2005b600080fd5b3480156100a657600080fd5b506100b060005481565b60405190815260200160405180910390f35b3480156100ce57600080fd5b506100d761013a565b005b3480156100e557600080fd5b506100b060015481565b3480156100fb57600080fd5b506100b061010a3660046101e3565b6101ac565b34801561011b57600080fd5b506100d76101cd565b34801561013057600080fd5b506100b060025481565b600054600154146101605760008054600155600280549161015a836101fc565b91905055505b60005b60048110156101a9576003805460018181018355600092909252437fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b9091015501610163565b50565b600381815481106101bc57600080fd5b600091825260209091200154905081565b6000805490806101dc836101fc565b9190505550565b6000602082840312156101f557600080fd5b5035919050565b60006001820161021c57634e487b7160e01b600052601160045260246000fd5b506001019056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x6080604052600436106100595760003560e01c8063323a5e0b1461009a5780633ccfd60b146100c25780638f775839146100d9578063a7a38f0b146100ef578063d0e30db01461010f578063d3be603b1461012457600080fd5b366100955760405134815233907f88a5966d370b9919b20f3e2c13ff65706f196a4e32cc2c12bf57088f885258749060200160405180910390a2005b600080fd5b3480156100a657600080fd5b506100b060005481565b60405190815260200160405180910390f35b3480156100ce57600080fd5b506100d761013a565b005b3480156100e557600080fd5b506100b060015481565b3480156100fb57600080fd5b506100b061010a3660046101e3565b6101ac565b34801561011b57600080fd5b506100d76101cd565b34801561013057600080fd5b506100b060025481565b600054600154146101605760008054600155600280549161015a836101fc565b91905055505b60005b60048110156101a9576003805460018181018355600092909252437fc2575a0e9e593c00f959f8c92f12db2869c3395a3b0502d05e2516446f71f85b9091015501610163565b50565b600381815481106101bc57600080fd5b600091825260209091200154905081565b6000805490806101dc836101fc565b9190505550565b6000602082840312156101f557600080fd5b5035919050565b60006001820161021c57634e487b7160e01b600052601160045260246000fd5b506001019056";
