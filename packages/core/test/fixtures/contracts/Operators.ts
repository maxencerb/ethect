// Written by scripts/bytecode.ts from contracts/test/Operators.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "function",
    "name": "authorizeOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "isOperator",
    "inputs": [
      {
        "name": "owner",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "operator",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "isOperatorFor",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "holder",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "revokeOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "internalType": "address"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "setOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "internalType": "address"
      },
      {
        "name": "approved",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "nonpayable"
  },
  {
    "type": "event",
    "name": "AuthorizedOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "holder",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      }
    ],
    "anonymous": false
  },
  {
    "type": "event",
    "name": "OperatorSet",
    "inputs": [
      {
        "name": "owner",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "operator",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "approved",
        "type": "bool",
        "indexed": false,
        "internalType": "bool"
      }
    ],
    "anonymous": false
  },
  {
    "type": "event",
    "name": "RevokedOperator",
    "inputs": [
      {
        "name": "operator",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      },
      {
        "name": "holder",
        "type": "address",
        "indexed": true,
        "internalType": "address"
      }
    ],
    "anonymous": false
  }
] as const;

/** What deploys the contract: its constructor, then its code. */
export const creation: Hex.Hex =
  "0x6080604052348015600f57600080fd5b506102cc8061001f6000396000f3fe608060405234801561001057600080fd5b50600436106100575760003560e01c8063558a72971461005c578063959b8c3f14610083578063b6363cf214610098578063d95b6371146100c6578063fad8b32a146100f1575b600080fd5b61006f61006a36600461023b565b610104565b604051901515815260200160405180910390f35b610096610091366004610277565b610174565b005b61006f6100a6366004610299565b600160209081526000928352604080842090915290825290205460ff1681565b61006f6100d4366004610299565b600060208181529281526040808220909352908152205460ff1681565b6100966100ff366004610277565b6101cb565b3360008181526001602090815260408083206001600160a01b038716808552908352818420805460ff191687151590811790915591519182529293917fceb576d9f15e4e200fdb5096d64d5dfd667e16def20c1eefd14256d8e3faa267910160405180910390a350600192915050565b6001600160a01b038116600081815260208181526040808320338085529252808320805460ff19166001179055519092917ff4caeb2d6ca8932a215a353d0703c326ec2d81fc68170f320eb2ab49e9df61f991a350565b6001600160a01b038116600081815260208181526040808320338085529252808320805460ff19169055519092917f50546e66e5f44d728365dc3908c63bc5cfeeab470722c1677e3073a6ac294aa191a350565b80356001600160a01b038116811461023657600080fd5b919050565b6000806040838503121561024e57600080fd5b6102578361021f565b91506020830135801515811461026c57600080fd5b809150509250929050565b60006020828403121561028957600080fd5b6102928261021f565b9392505050565b600080604083850312156102ac57600080fd5b6102b58361021f565b91506102c36020840161021f565b9050925092905056";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x608060405234801561001057600080fd5b50600436106100575760003560e01c8063558a72971461005c578063959b8c3f14610083578063b6363cf214610098578063d95b6371146100c6578063fad8b32a146100f1575b600080fd5b61006f61006a36600461023b565b610104565b604051901515815260200160405180910390f35b610096610091366004610277565b610174565b005b61006f6100a6366004610299565b600160209081526000928352604080842090915290825290205460ff1681565b61006f6100d4366004610299565b600060208181529281526040808220909352908152205460ff1681565b6100966100ff366004610277565b6101cb565b3360008181526001602090815260408083206001600160a01b038716808552908352818420805460ff191687151590811790915591519182529293917fceb576d9f15e4e200fdb5096d64d5dfd667e16def20c1eefd14256d8e3faa267910160405180910390a350600192915050565b6001600160a01b038116600081815260208181526040808320338085529252808320805460ff19166001179055519092917ff4caeb2d6ca8932a215a353d0703c326ec2d81fc68170f320eb2ab49e9df61f991a350565b6001600160a01b038116600081815260208181526040808320338085529252808320805460ff19169055519092917f50546e66e5f44d728365dc3908c63bc5cfeeab470722c1677e3073a6ac294aa191a350565b80356001600160a01b038116811461023657600080fd5b919050565b6000806040838503121561024e57600080fd5b6102578361021f565b91506020830135801515811461026c57600080fd5b809150509250929050565b60006020828403121561028957600080fd5b6102928261021f565b9392505050565b600080604083850312156102ac57600080fd5b6102b58361021f565b91506102c36020840161021f565b9050925092905056";
