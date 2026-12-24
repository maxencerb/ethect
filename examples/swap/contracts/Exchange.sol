// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {WETH} from "devnet/WETH.sol";
import {Permit2} from "./Permit2.sol";

interface IERC20 {
    function balanceOf(address owner) external view returns (uint256);
}

/// Moves tokens, whether or not they return something.
library Move {
    function send(address token, address to, uint256 amount) internal {
        (bool success, bytes memory returned) =
            token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        require(success && (returned.length == 0 || abi.decode(returned, (bool))), "TRANSFER_FAILED");
    }
}

/// A pool of two tokens that keeps the product of its reserves.
contract Pool {
    uint24 public immutable fee;
    mapping(address token => uint256) public reserve;

    constructor(uint24 fee_) {
        fee = fee_;
    }

    /// Counts what was sent to the pool.
    function sync(address a, address b) external {
        reserve[a] = IERC20(a).balanceOf(address(this));
        reserve[b] = IERC20(b).balanceOf(address(this));
    }

    function quote(address tokenIn, address tokenOut, uint256 amountIn) public view returns (uint256) {
        uint256 kept = amountIn * (1e6 - fee);
        return kept * reserve[tokenOut] / (reserve[tokenIn] * 1e6 + kept);
    }

    /// Swaps an amount that was sent to the pool just before.
    function swap(address tokenIn, address tokenOut, uint256 amountIn, address to) external returns (uint256 out) {
        // Uniswap's "insufficient input amount": a token that takes a fee as it moves ends here.
        require(IERC20(tokenIn).balanceOf(address(this)) >= reserve[tokenIn] + amountIn, "IIA");
        out = quote(tokenIn, tokenOut, amountIn);
        reserve[tokenIn] += amountIn;
        reserve[tokenOut] -= out;
        Move.send(tokenOut, to, out);
    }
}

/// Where the pools are, by their two tokens and their fee.
contract Pools {
    mapping(address => mapping(address => mapping(uint24 => Pool))) public getPool;

    function create(address a, address b, uint24 fee) external returns (Pool pool) {
        pool = new Pool(fee);
        getPool[a][b][fee] = pool;
        getPool[b][a][fee] = pool;
    }
}

/// Uniswap's paths, `token | fee | token | fee | token`, read one pool at a time.
library Path {
    function hops(bytes calldata path) internal pure returns (uint256) {
        require(path.length >= 43 && (path.length - 20) % 23 == 0, "path");
        return (path.length - 20) / 23;
    }

    function hop(bytes calldata path, uint256 i) internal pure returns (address tokenIn, uint24 fee, address tokenOut) {
        uint256 at = i * 23;
        tokenIn = address(bytes20(path[at:at + 20]));
        fee = uint24(bytes3(path[at + 20:at + 23]));
        tokenOut = address(bytes20(path[at + 23:at + 43]));
    }
}

/// Answers `quoteExactInput` as Uniswap's QuoterV2 declares it. A path with no pool reverts with nothing.
contract Quoter {
    Pools private immutable pools;

    constructor(Pools pools_) {
        pools = pools_;
    }

    function quoteExactInput(bytes calldata path, uint256 amountIn)
        external
        returns (
            uint256 amountOut,
            uint160[] memory sqrtPriceX96AfterList,
            uint32[] memory initializedTicksCrossedList,
            uint256 gasEstimate
        )
    {
        uint256 hops = Path.hops(path);
        amountOut = amountIn;
        for (uint256 i; i < hops; i++) {
            (address tokenIn, uint24 fee, address tokenOut) = Path.hop(path, i);
            Pool pool = pools.getPool(tokenIn, tokenOut, fee);
            if (address(pool) == address(0)) revert();
            amountOut = pool.quote(tokenIn, tokenOut, amountOut);
        }
        sqrtPriceX96AfterList = new uint160[](hops);
        initializedTicksCrossedList = new uint32[](hops);
        gasEstimate = 100_000 * hops;
    }
}

/// The commands of Uniswap's Universal Router this app uses, with its functions and its errors.
contract UniversalRouter {
    Pools private immutable pools;
    Permit2 private immutable permit2;
    WETH private immutable weth;

    uint256 private constant V3_SWAP_EXACT_IN = 0x00;
    uint256 private constant PERMIT2_PERMIT = 0x0a;
    uint256 private constant WRAP_ETH = 0x0b;
    uint256 private constant UNWRAP_WETH = 0x0c;
    /// Stands for "what the router holds" where an amount is given.
    uint256 private constant CONTRACT_BALANCE = 1 << 255;

    error ExecutionFailed(uint256 commandIndex, bytes message);
    error TransactionDeadlinePassed();
    error LengthMismatch();
    error InvalidCommandType(uint256 commandType);
    error V3TooLittleReceived();
    error InsufficientToken();
    error InsufficientETH();

    constructor(Pools pools_, Permit2 permit2_, WETH weth_) {
        pools = pools_;
        permit2 = permit2_;
        weth = weth_;
    }

    receive() external payable {}

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable {
        if (block.timestamp > deadline) revert TransactionDeadlinePassed();
        if (commands.length != inputs.length) revert LengthMismatch();
        for (uint256 i; i < commands.length; i++) {
            uint256 command = uint8(commands[i]) & 0x3f;
            if (command == V3_SWAP_EXACT_IN) {
                _swap(inputs[i]);
            } else if (command == PERMIT2_PERMIT) {
                (Permit2.PermitSingle memory single, bytes memory signature) =
                    abi.decode(inputs[i], (Permit2.PermitSingle, bytes));
                (bool success, bytes memory output) =
                    address(permit2).call(abi.encodeCall(Permit2.permit, (msg.sender, single, signature)));
                if (!success && uint8(commands[i]) & 0x80 == 0) revert ExecutionFailed(i, output);
            } else if (command == WRAP_ETH) {
                (address to, uint256 amount) = abi.decode(inputs[i], (address, uint256));
                if (amount == CONTRACT_BALANCE) amount = address(this).balance;
                if (amount > address(this).balance) revert InsufficientETH();
                weth.deposit{value: amount}();
                if (_recipient(to) != address(this)) Move.send(address(weth), _recipient(to), amount);
            } else if (command == UNWRAP_WETH) {
                (address to, uint256 least) = abi.decode(inputs[i], (address, uint256));
                uint256 amount = weth.balanceOf(address(this));
                if (amount < least) revert InsufficientETH();
                weth.withdraw(amount);
                (bool sent,) = _recipient(to).call{value: amount}("");
                require(sent, "ETH_TRANSFER_FAILED");
            } else {
                revert InvalidCommandType(command);
            }
        }
    }

    function _swap(bytes calldata input) private {
        (address to, uint256 amount, uint256 least,, bool payerIsUser) =
            abi.decode(input, (address, uint256, uint256, bytes, bool));
        bytes calldata path = _path(input);
        uint256 hops = Path.hops(path);
        for (uint256 i; i < hops; i++) {
            amount = _hop(path, i, amount, i == 0 && payerIsUser, i + 1 == hops ? _recipient(to) : address(this));
        }
        if (amount < least) revert V3TooLittleReceived();
    }

    /// One pool of a path: paid by the user the first time, by the router after.
    function _hop(bytes calldata path, uint256 i, uint256 amount, bool byUser, address to) private returns (uint256) {
        (address tokenIn, uint24 fee, address tokenOut) = Path.hop(path, i);
        Pool pool = pools.getPool(tokenIn, tokenOut, fee);
        if (address(pool) == address(0)) revert();
        if (byUser) {
            permit2.transferFrom(msg.sender, address(pool), uint160(amount), tokenIn);
        } else {
            if (amount == CONTRACT_BALANCE) amount = IERC20(tokenIn).balanceOf(address(this));
            Move.send(tokenIn, address(pool), amount);
        }
        return pool.swap(tokenIn, tokenOut, amount, to);
    }

    /// The `bytes path` of the input, the fourth of its values.
    function _path(bytes calldata input) private pure returns (bytes calldata path) {
        assembly {
            let at := add(input.offset, calldataload(add(input.offset, 0x60)))
            path.offset := add(at, 0x20)
            path.length := calldataload(at)
        }
    }

    /// The two addresses that stand for the sender and for the router.
    function _recipient(address to) private view returns (address) {
        if (to == address(1)) return msg.sender;
        if (to == address(2)) return address(this);
        return to;
    }
}
