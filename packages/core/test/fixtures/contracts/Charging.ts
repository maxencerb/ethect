// Written by scripts/bytecode.ts from contracts/test/Charging.sol. Do not edit: change the source and run it again.
import type * as Hex from "../../../src/primitives/Hex.ts";

/** Its ABI, as the compiler gives it. */
export const abi = [
  {
    "type": "constructor",
    "inputs": [
      {
        "name": "token_",
        "type": "address",
        "internalType": "contract ERC20"
      }
    ],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "postOp",
    "inputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "context",
        "type": "bytes",
        "internalType": "bytes"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "postOp",
    "inputs": [
      {
        "name": "mode",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "context",
        "type": "bytes",
        "internalType": "bytes"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "token",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "contract ERC20"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "validatePaymasterUserOp",
    "inputs": [
      {
        "name": "operation",
        "type": "tuple",
        "internalType": "struct Charging.Packed",
        "components": [
          {
            "name": "sender",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "nonce",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "initCode",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "callData",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "accountGasLimits",
            "type": "bytes32",
            "internalType": "bytes32"
          },
          {
            "name": "preVerificationGas",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "gasFees",
            "type": "bytes32",
            "internalType": "bytes32"
          },
          {
            "name": "paymasterAndData",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "signature",
            "type": "bytes",
            "internalType": "bytes"
          }
        ]
      },
      {
        "name": "",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bytes",
        "internalType": "bytes"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "pure"
  },
  {
    "type": "function",
    "name": "validatePaymasterUserOp",
    "inputs": [
      {
        "name": "operation",
        "type": "tuple",
        "internalType": "struct Charging.Operation",
        "components": [
          {
            "name": "sender",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "nonce",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "initCode",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "callData",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "callGasLimit",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "verificationGasLimit",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "preVerificationGas",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "maxFeePerGas",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "maxPriorityFeePerGas",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "paymasterAndData",
            "type": "bytes",
            "internalType": "bytes"
          },
          {
            "name": "signature",
            "type": "bytes",
            "internalType": "bytes"
          }
        ]
      },
      {
        "name": "",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "bytes",
        "internalType": "bytes"
      },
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
  "0x60a0604052348015600f57600080fd5b5060405161050f38038061050f833981016040819052602c91603c565b6001600160a01b0316608052606a565b600060208284031215604d57600080fd5b81516001600160a01b0381168114606357600080fd5b9392505050565b60805161048461008b6000396000818160c1015261017301526104846000f3fe608060405234801561001057600080fd5b50600436106100575760003560e01c806352b7512c1461005c5780637c627b2114610086578063a9a234091461009b578063f465c77e146100ae578063fc0c546a146100bc575b600080fd5b61006f61006a366004610220565b6100fb565b60405161007d929190610274565b60405180910390f35b610099610094366004610328565b61013d565b005b6100996100a936600461038d565b61014e565b61006f61006a3660046103e7565b6100e37f000000000000000000000000000000000000000000000000000000000000000081565b6040516001600160a01b03909116815260200161007d565b6060600061010c602086018661043e565b604080516001600160a01b0390921660208301520160408051601f1981840301815291905295600095509350505050565b6101478484610169565b5050505050565b8360ff16600214610163576101638383610169565b50505050565b6001600160a01b037f0000000000000000000000000000000000000000000000000000000000000000166323b872dd6101a48385018561043e565b6040516001600160e01b031960e084901b1681526001600160a01b039091166004820152306024820152600160448201526064016020604051808303816000875af11580156101f7573d6000803e3d6000fd5b505050506040513d601f19601f8201168201806040525081019061021b9190610462565b505050565b60008060006060848603121561023557600080fd5b833567ffffffffffffffff81111561024c57600080fd5b8401610120818703121561025f57600080fd5b95602085013595506040909401359392505050565b604081526000835180604084015260005b818110156102a25760208187018101516060868401015201610285565b506000606082850101526060601f19601f8301168401019150508260208301529392505050565b803560ff811681146102da57600080fd5b919050565b60008083601f8401126102f157600080fd5b50813567ffffffffffffffff81111561030957600080fd5b60208301915083602082850101111561032157600080fd5b9250929050565b60008060008060006080868803121561034057600080fd5b610349866102c9565b9450602086013567ffffffffffffffff81111561036557600080fd5b610371888289016102df565b9699909850959660408101359660609091013595509350505050565b600080600080606085870312156103a357600080fd5b6103ac856102c9565b9350602085013567ffffffffffffffff8111156103c857600080fd5b6103d4878288016102df565b9598909750949560400135949350505050565b6000806000606084860312156103fc57600080fd5b833567ffffffffffffffff81111561041357600080fd5b8401610160818703121561025f57600080fd5b6001600160a01b038116811461043b57600080fd5b50565b60006020828403121561045057600080fd5b813561045b81610426565b9392505050565b60006020828403121561047457600080fd5b8151801515811461045b57600080fd";

/** The code of the contract once it is deployed. */
export const runtime: Hex.Hex =
  "0x608060405234801561001057600080fd5b50600436106100575760003560e01c806352b7512c1461005c5780637c627b2114610086578063a9a234091461009b578063f465c77e146100ae578063fc0c546a146100bc575b600080fd5b61006f61006a366004610220565b6100fb565b60405161007d929190610274565b60405180910390f35b610099610094366004610328565b61013d565b005b6100996100a936600461038d565b61014e565b61006f61006a3660046103e7565b6100e37f000000000000000000000000000000000000000000000000000000000000000081565b6040516001600160a01b03909116815260200161007d565b6060600061010c602086018661043e565b604080516001600160a01b0390921660208301520160408051601f1981840301815291905295600095509350505050565b6101478484610169565b5050505050565b8360ff16600214610163576101638383610169565b50505050565b6001600160a01b037f0000000000000000000000000000000000000000000000000000000000000000166323b872dd6101a48385018561043e565b6040516001600160e01b031960e084901b1681526001600160a01b039091166004820152306024820152600160448201526064016020604051808303816000875af11580156101f7573d6000803e3d6000fd5b505050506040513d601f19601f8201168201806040525081019061021b9190610462565b505050565b60008060006060848603121561023557600080fd5b833567ffffffffffffffff81111561024c57600080fd5b8401610120818703121561025f57600080fd5b95602085013595506040909401359392505050565b604081526000835180604084015260005b818110156102a25760208187018101516060868401015201610285565b506000606082850101526060601f19601f8301168401019150508260208301529392505050565b803560ff811681146102da57600080fd5b919050565b60008083601f8401126102f157600080fd5b50813567ffffffffffffffff81111561030957600080fd5b60208301915083602082850101111561032157600080fd5b9250929050565b60008060008060006080868803121561034057600080fd5b610349866102c9565b9450602086013567ffffffffffffffff81111561036557600080fd5b610371888289016102df565b9699909850959660408101359660609091013595509350505050565b600080600080606085870312156103a357600080fd5b6103ac856102c9565b9350602085013567ffffffffffffffff8111156103c857600080fd5b6103d4878288016102df565b9598909750949560400135949350505050565b6000806000606084860312156103fc57600080fd5b833567ffffffffffffffff81111561041357600080fd5b8401610160818703121561025f57600080fd5b6001600160a01b038116811461043b57600080fd5b50565b60006020828403121561045057600080fd5b813561045b81610426565b9392505050565b60006020828403121561047457600080fd5b8151801515811461045b57600080fd";
