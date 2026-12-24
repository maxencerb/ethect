// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "./ERC20.sol";

/// Pays for the gas of anybody, and takes one unit of a token from the account after its calls. The
/// entry point undoes the calls when it cannot. For entry point 0.6, and for those from 0.7 on.
contract Charging {
    ERC20 public immutable token;

    constructor(ERC20 token_) {
        token = token_;
    }

    struct Operation {
        address sender;
        uint256 nonce;
        bytes initCode;
        bytes callData;
        uint256 callGasLimit;
        uint256 verificationGasLimit;
        uint256 preVerificationGas;
        uint256 maxFeePerGas;
        uint256 maxPriorityFeePerGas;
        bytes paymasterAndData;
        bytes signature;
    }

    struct Packed {
        address sender;
        uint256 nonce;
        bytes initCode;
        bytes callData;
        bytes32 accountGasLimits;
        uint256 preVerificationGas;
        bytes32 gasFees;
        bytes paymasterAndData;
        bytes signature;
    }

    function validatePaymasterUserOp(Operation calldata operation, bytes32, uint256)
        external
        pure
        returns (bytes memory, uint256)
    {
        return (abi.encode(operation.sender), 0);
    }

    function validatePaymasterUserOp(Packed calldata operation, bytes32, uint256)
        external
        pure
        returns (bytes memory, uint256)
    {
        return (abi.encode(operation.sender), 0);
    }

    /// Entry point 0.6 comes a second time once it undid the calls (mode 2): it is not to revert then.
    function postOp(uint8 mode, bytes calldata context, uint256) external {
        if (mode != 2) charge(context);
    }

    function postOp(uint8, bytes calldata context, uint256, uint256) external {
        charge(context);
    }

    function charge(bytes calldata context) private {
        token.transferFrom(abi.decode(context, (address)), address(this), 1);
    }
}
