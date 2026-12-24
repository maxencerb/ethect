// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "./ERC20.sol";

/// An ERC-20 with the permit of ERC-2612, for tests: anyone mints. What a token says of its
/// permit differs from one to the next, so each deployment says what it is given to say.
contract PermitToken is ERC20 {
    string public constant name = "Permit Token";
    string public constant symbol = "PRMT";

    /// The functions the token has, as bits. One it lacks reverts with no data, as one no contract has.
    uint256 constant NONCES = 1;
    uint256 constant SEPARATOR = 2;
    uint256 constant TYPEHASH = 4;
    uint256 constant VERSION = 8;
    uint256 constant DOMAIN = 16;
    /// `eip712Domain` as stETH has it: other values than those of ERC-5267.
    uint256 constant STETH_DOMAIN = 32;
    /// The type hash of the permit of DAI.
    uint256 constant DAI_TYPEHASH = 64;
    /// An `eip712Domain` that names an extension.
    uint256 constant EXTENDED = 128;

    bytes32 constant SALT = keccak256("salt");
    bytes32 constant PERMIT =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    uint256 immutable has;
    /// The fields of the domain, as the bits of ERC-5267: name, version, chainId, contract, salt.
    uint256 immutable fields;
    /// The version is one digit.
    uint256 immutable digit;

    mapping(address owner => uint256) used;

    error ERC2612ExpiredSignature(uint256 deadline);
    error ERC2612InvalidSigner(address signer, address owner);

    constructor(uint256 has_, uint256 fields_, uint256 digit_) {
        has = has_;
        fields = fields_;
        digit = digit_;
    }

    function mint(address to, uint256 value) external {
        _move(address(0), to, value);
    }

    function nonces(address owner) external view returns (uint256) {
        _only(NONCES);
        return used[owner];
    }

    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        _only(SEPARATOR);
        return _separator();
    }

    function PERMIT_TYPEHASH() external view returns (bytes32) {
        if (has & DAI_TYPEHASH != 0) {
            return keccak256("Permit(address holder,address spender,uint256 nonce,uint256 expiry,bool allowed)");
        }
        _only(TYPEHASH);
        return PERMIT;
    }

    function version() external view returns (string memory) {
        _only(VERSION);
        return _version();
    }

    function eip712Domain() external view {
        if (has & STETH_DOMAIN != 0) _give(abi.encode(name, _version(), block.chainid, address(this)));
        _only(DOMAIN);
        uint256[] memory extensions = new uint256[](has & EXTENDED != 0 ? 1 : 0);
        _give(
            abi.encode(
                bytes1(uint8(fields)), name, _version(), block.chainid, address(this), SALT, extensions
            )
        );
    }

    function permit(
        address owner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        if (block.timestamp > deadline) revert ERC2612ExpiredSignature(deadline);
        bytes32 message = keccak256(abi.encode(PERMIT, owner, spender, value, used[owner]++, deadline));
        address signer = ecrecover(keccak256(abi.encodePacked(hex"1901", _separator(), message)), v, r, s);
        if (signer == address(0) || signer != owner) revert ERC2612InvalidSigner(signer, owner);
        allowance[owner][spender] = value;
        emit Approval(owner, spender, value);
    }

    /// The hash of the domain with the fields it has, in the order of EIP-712.
    function _separator() private view returns (bytes32) {
        bytes memory names;
        bytes memory values;
        if (fields & 1 != 0) {
            names = "string name";
            values = abi.encode(keccak256(bytes(name)));
        }
        if (fields & 2 != 0) {
            names = _then(names, "string version");
            values = bytes.concat(values, keccak256(bytes(_version())));
        }
        if (fields & 4 != 0) {
            names = _then(names, "uint256 chainId");
            values = bytes.concat(values, bytes32(block.chainid));
        }
        if (fields & 8 != 0) {
            names = _then(names, "address verifyingContract");
            values = bytes.concat(values, bytes32(uint256(uint160(address(this)))));
        }
        if (fields & 16 != 0) {
            names = _then(names, "bytes32 salt");
            values = bytes.concat(values, SALT);
        }
        return keccak256(bytes.concat(keccak256(bytes.concat("EIP712Domain(", names, ")")), values));
    }

    function _then(bytes memory names, bytes memory next) private pure returns (bytes memory) {
        return names.length == 0 ? next : bytes.concat(names, ",", next);
    }

    function _version() private view returns (string memory) {
        return string(abi.encodePacked(bytes1(uint8(48 + digit))));
    }

    function _only(uint256 bit) private view {
        if (has & bit == 0) {
            assembly {
                revert(0, 0)
            }
        }
    }

    function _give(bytes memory data) private pure {
        assembly {
            return(add(data, 32), mload(data))
        }
    }
}
