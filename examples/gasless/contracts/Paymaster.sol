// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// An operation, as entry point 0.6 has it.
struct UserOperation {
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

interface IToken {
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// Pays the gas of the operations its service signed, for nothing or against a token. Written for the
/// examples: it stands in for the contract of a gas service, on a local chain.
///
///   paymasterAndData   this address, then the terms (validUntil, token, rate), then the signature
///   token              zero when the app pays. Otherwise the account is charged after its calls,
///                      out of what it approved: `rate` units of the token for one ether
contract Paymaster {
    address public immutable entryPoint;
    address public immutable signer;

    uint256 private constant TERMS = 20;
    uint256 private constant SIGNATURE = 116;
    /// What charging the account costs, which the entry point does not count yet.
    uint256 private constant CHARGE_GAS = 60_000;

    event Charged(address indexed account, address indexed token, uint256 amount);

    constructor(address entryPoint_, address signer_) {
        entryPoint = entryPoint_;
        signer = signer_;
    }

    /// What the service signs: the whole operation but its two signatures, and the terms.
    function hashOf(UserOperation calldata operation, bytes calldata terms) public view returns (bytes32) {
        bytes32 gas = keccak256(
            abi.encode(
                operation.callGasLimit,
                operation.verificationGasLimit,
                operation.preVerificationGas,
                operation.maxFeePerGas,
                operation.maxPriorityFeePerGas
            )
        );
        return keccak256(
            abi.encode(
                operation.sender,
                operation.nonce,
                keccak256(operation.initCode),
                keccak256(operation.callData),
                gas,
                keccak256(terms),
                block.chainid,
                address(this)
            )
        );
    }

    function validatePaymasterUserOp(UserOperation calldata operation, bytes32, uint256)
        external
        view
        returns (bytes memory context, uint256 validationData)
    {
        require(msg.sender == entryPoint, "only the entry point");
        bytes calldata terms = operation.paymasterAndData[TERMS:SIGNATURE];
        bytes calldata signature = operation.paymasterAndData[SIGNATURE:];
        (uint48 validUntil, address token, uint256 rate) = abi.decode(terms, (uint48, address, uint256));
        bytes32 hash =
            keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", hashOf(operation, terms)));
        bool isSigned = signature.length == 65
            && ecrecover(hash, uint8(signature[64]), bytes32(signature[0:32]), bytes32(signature[32:64])) == signer;
        if (token != address(0)) context = abi.encode(operation.sender, token, rate, operation.maxFeePerGas);
        validationData = (uint256(validUntil) << 160) | (isSigned ? 0 : 1);
    }

    /// After the calls. When the account cannot be charged, the entry point undoes its calls and comes
    /// back a second time: the service then pays for the gas of an operation that did nothing.
    function postOp(uint8 mode, bytes calldata context, uint256 gasCost) external {
        require(msg.sender == entryPoint, "only the entry point");
        if (mode == 2) return;
        (address account, address token, uint256 rate, uint256 gasPrice) =
            abi.decode(context, (address, address, uint256, uint256));
        uint256 amount = (gasCost + CHARGE_GAS * gasPrice) * rate / 1 ether;
        require(IToken(token).transferFrom(account, address(this), amount), "the token refused");
        emit Charged(account, token, amount);
    }
}
