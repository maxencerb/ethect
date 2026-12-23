// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IVault {
    function asset() external view returns (address);
    function deposit(uint256 assets, address receiver) external returns (uint256 shares);
}

interface IPermitToken {
    function approve(address spender, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external;
}

enum PermitKind {
    None,
    ERC2612,
    Permit2
}

struct TokenPermit {
    PermitKind kind;
    bytes data;
}

/// Deposits in a vault with a permit in place of an approval, with the ABI of Morpho's contract of
/// the same name. Written for the examples: ERC-2612 only, and no referral fee.
contract VaultBundlesV1 {
    error DeadlinePassed();
    error SlippageExceeded();

    function vaultBundlesV1Deposit(
        address vault,
        uint256 assets,
        uint256 maxSharePriceE27,
        TokenPermit memory assetPermit,
        uint256,
        address,
        uint256 deadline
    ) external payable {
        if (block.timestamp > deadline) revert DeadlinePassed();
        IPermitToken token = IPermitToken(IVault(vault).asset());
        if (assetPermit.kind == PermitKind.ERC2612) {
            (uint256 expires, uint8 v, bytes32 r, bytes32 s) =
                abi.decode(assetPermit.data, (uint256, uint8, bytes32, bytes32));
            // Someone else may have used the permit already: the transfer says whether it is enough.
            try token.permit(msg.sender, address(this), assets, expires, v, r, s) {} catch {}
        }
        token.transferFrom(msg.sender, address(this), assets);
        token.approve(vault, assets);
        uint256 shares = IVault(vault).deposit(assets, msg.sender);
        if ((assets * 1e27 + shares - 1) / shares > maxSharePriceE27) revert SlippageExceeded();
    }
}
