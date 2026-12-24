// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

interface IERC20Permit {
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
}

/// The allowances of Uniswap's Permit2, for tests: a token is approved to it once, then a
/// signature lets a spender take an amount until a date. The functions, the errors and the typed
/// data are those of the one at 0x000000000022D473030F116dDEE9F6B43aC78BA3.
contract Permit2 {
    struct PermitDetails {
        address token;
        uint160 amount;
        uint48 expiration;
        uint48 nonce;
    }

    struct PermitSingle {
        PermitDetails details;
        address spender;
        uint256 sigDeadline;
    }

    struct Allowed {
        uint160 amount;
        uint48 expiration;
        uint48 nonce;
    }

    string constant DETAILS = "PermitDetails(address token,uint160 amount,uint48 expiration,uint48 nonce)";
    string constant SINGLE = "PermitSingle(PermitDetails details,address spender,uint256 sigDeadline)";

    mapping(address owner => mapping(address token => mapping(address spender => Allowed))) public allowance;

    error AllowanceExpired(uint256 deadline);
    error InsufficientAllowance(uint256 amount);
    error SignatureExpired(uint256 signatureDeadline);
    error InvalidNonce();
    error InvalidSigner();

    function permit(address owner, PermitSingle calldata single, bytes calldata signature) external {
        if (block.timestamp > single.sigDeadline) revert SignatureExpired(single.sigDeadline);
        PermitDetails calldata details = single.details;
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,uint256 chainId,address verifyingContract)"),
                keccak256("Permit2"),
                block.chainid,
                address(this)
            )
        );
        bytes32 message = keccak256(
            abi.encode(
                keccak256(abi.encodePacked(SINGLE, DETAILS)),
                keccak256(abi.encode(keccak256(bytes(DETAILS)), details)),
                single.spender,
                single.sigDeadline
            )
        );
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        address signer = ecrecover(keccak256(abi.encodePacked(hex"1901", domain, message)), uint8(signature[64]), r, s);
        if (signer == address(0) || signer != owner) revert InvalidSigner();

        Allowed storage allowed = allowance[owner][details.token][single.spender];
        if (allowed.nonce != details.nonce) revert InvalidNonce();
        allowed.amount = details.amount;
        allowed.expiration = details.expiration;
        allowed.nonce = details.nonce + 1;
    }

    function transferFrom(address from, address to, uint160 amount, address token) external {
        Allowed storage allowed = allowance[from][token][msg.sender];
        if (block.timestamp > allowed.expiration) revert AllowanceExpired(allowed.expiration);
        if (allowed.amount < amount) revert InsufficientAllowance(allowed.amount);
        allowed.amount -= amount;
        IERC20(token).transferFrom(from, to, amount);
    }
}

/// Two commands of Uniswap's Universal Router: the permit, and a swap, which gives as much as it takes.
contract Router {
    Permit2 immutable permit2;

    error TransactionDeadlinePassed();
    error V3TooLittleReceived();

    constructor(Permit2 permit2_) {
        permit2 = permit2_;
    }

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable {
        if (block.timestamp > deadline) revert TransactionDeadlinePassed();
        for (uint256 i; i < commands.length; i++) {
            if (commands[i] == 0x0a) {
                (Permit2.PermitSingle memory single, bytes memory signature) =
                    abi.decode(inputs[i], (Permit2.PermitSingle, bytes));
                permit2.permit(msg.sender, single, signature);
            } else {
                _swap(inputs[i]);
            }
        }
    }

    function _swap(bytes calldata input) private {
        (, uint256 amount, uint256 least, bytes memory path,) =
            abi.decode(input, (address, uint256, uint256, bytes, bool));
        if (amount < least) revert V3TooLittleReceived();
        permit2.transferFrom(msg.sender, address(this), uint160(amount), _at(path, 0));
        IERC20(_at(path, path.length - 20)).transfer(msg.sender, amount);
    }

    function _at(bytes memory path, uint256 index) private pure returns (address token) {
        assembly {
            token := shr(96, mload(add(add(path, 32), index)))
        }
    }
}

/// A pool that takes a token with its permit in the same call, as the one of Aave does.
contract Lender {
    mapping(address account => uint256) public supplied;

    function supply(address asset, uint256 amount, address onBehalfOf, uint16) external {
        _take(asset, amount, onBehalfOf);
    }

    function supplyWithPermit(
        address asset,
        uint256 amount,
        address onBehalfOf,
        uint16,
        uint256 deadline,
        uint8 permitV,
        bytes32 permitR,
        bytes32 permitS
    ) external {
        IERC20Permit(asset).permit(msg.sender, address(this), amount, deadline, permitV, permitR, permitS);
        _take(asset, amount, onBehalfOf);
    }

    function _take(address asset, uint256 amount, address onBehalfOf) private {
        IERC20(asset).transferFrom(msg.sender, address(this), amount);
        supplied[onBehalfOf] += amount;
    }
}
