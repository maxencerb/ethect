// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IToken {
    function balanceOf(address owner) external view returns (uint256);
}

/// A vault with what an app uses of a Morpho vault (V1): ERC-4626 with shares of 18 decimals, the
/// markets it supplies, its fee, and the errors it refuses with. Written for the examples: it keeps
/// what it is given, and anyone sets its cap and what it can pay out at once.
contract MetaMorpho {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    address public asset;
    address public MORPHO;
    uint96 public fee;
    bytes32[] public withdrawQueue;

    uint256 public totalSupply;
    mapping(address owner => uint256) public balanceOf;
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    uint256 public cap;
    uint256 public illiquid;

    /// Shares have 18 decimals and the assets of these vaults 6.
    uint256 private constant OFFSET = 1e12;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares);
    event Withdraw(
        address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares
    );

    error AllCapsReached();
    error NotEnoughLiquidity();
    error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed);
    error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed);

    function init(
        string calldata name_,
        string calldata symbol_,
        address asset_,
        address morpho,
        uint96 fee_,
        bytes32[] calldata queue
    ) external {
        (name, symbol, asset, MORPHO, fee, withdrawQueue) = (name_, symbol_, asset_, morpho, fee_, queue);
        cap = type(uint256).max;
        // What it lends from the start is someone's: a share is worth one dollar.
        totalSupply = totalAssets() * OFFSET;
    }

    function setCap(uint256 cap_) external {
        cap = cap_;
    }

    /// What is lent out and cannot be paid back now.
    function setIlliquid(uint256 assets) external {
        illiquid = assets;
    }

    function withdrawQueueLength() external view returns (uint256) {
        return withdrawQueue.length;
    }

    function totalAssets() public view returns (uint256) {
        return IToken(asset).balanceOf(address(this));
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return assets * (totalSupply + OFFSET) / (totalAssets() + 1);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return shares * (totalAssets() + 1) / (totalSupply + OFFSET);
    }

    function previewDeposit(uint256 assets) external view returns (uint256) {
        return convertToShares(assets);
    }

    function previewRedeem(uint256 shares) external view returns (uint256) {
        return convertToAssets(shares);
    }

    function maxDeposit(address) public view returns (uint256) {
        uint256 held = totalAssets();
        return held < cap ? cap - held : 0;
    }

    function maxWithdraw(address owner) public view returns (uint256) {
        uint256 owned = convertToAssets(balanceOf[owner]);
        uint256 liquid = _liquid();
        return owned < liquid ? owned : liquid;
    }

    function maxRedeem(address owner) external view returns (uint256) {
        uint256 shares = convertToShares(maxWithdraw(owner));
        return shares < balanceOf[owner] ? shares : balanceOf[owner];
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        shares = convertToShares(assets);
        if (assets > maxDeposit(receiver)) revert AllCapsReached();
        _token(abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), assets));
        totalSupply += shares;
        balanceOf[receiver] += shares;
        emit Transfer(address(0), receiver, shares);
        emit Deposit(msg.sender, receiver, assets, shares);
    }

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        uint256 total = totalAssets() + 1;
        shares = (assets * (totalSupply + OFFSET) + total - 1) / total;
        _withdraw(assets, shares, receiver, owner);
    }

    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
        assets = convertToAssets(shares);
        _withdraw(assets, shares, receiver, owner);
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        return _transfer(msg.sender, to, value);
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        _spend(from, value);
        return _transfer(from, to, value);
    }

    function _withdraw(uint256 assets, uint256 shares, address receiver, address owner) private {
        _spend(owner, shares);
        uint256 balance = balanceOf[owner];
        if (balance < shares) revert ERC20InsufficientBalance(owner, balance, shares);
        if (assets > _liquid()) revert NotEnoughLiquidity();
        balanceOf[owner] = balance - shares;
        totalSupply -= shares;
        emit Transfer(owner, address(0), shares);
        _token(abi.encodeWithSignature("transfer(address,uint256)", receiver, assets));
        emit Withdraw(msg.sender, receiver, owner, assets, shares);
    }

    function _spend(address owner, uint256 value) private {
        if (msg.sender == owner) return;
        uint256 allowed = allowance[owner][msg.sender];
        if (allowed < value) revert ERC20InsufficientAllowance(msg.sender, allowed, value);
        if (allowed != type(uint256).max) allowance[owner][msg.sender] = allowed - value;
    }

    function _transfer(address from, address to, uint256 value) private returns (bool) {
        uint256 balance = balanceOf[from];
        if (balance < value) revert ERC20InsufficientBalance(from, balance, value);
        balanceOf[from] = balance - value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
        return true;
    }

    function _liquid() private view returns (uint256) {
        uint256 held = totalAssets();
        return held > illiquid ? held - illiquid : 0;
    }

    /// Calls the token, whether it returns a boolean or nothing, and reverts as it reverts.
    function _token(bytes memory data) private {
        (bool success, bytes memory result) = asset.call(data);
        if (!success) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
        require(result.length == 0 || abi.decode(result, (bool)), "the token refused");
    }
}
