// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {ERC7821} from "@openzeppelin/contracts/account/extensions/draft-ERC7821.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {ERC721Holder} from "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import {SignerEIP7702} from "@openzeppelin/contracts/utils/cryptography/signers/SignerEIP7702.sol";

/// What your account runs. It obeys its key.
contract MyAccount is Account, SignerEIP7702, ERC7821, ERC721Holder, ERC1155Holder {
    /// Who may ask for a batch: the account itself, and the contract of
    /// ERC-4337 once `Account` has checked the signature of the key.
    function _erc7821AuthorizedExecutor(address caller, bytes32, bytes calldata) internal view override returns (bool) {
        return caller == address(this) || caller == address(entryPoint());
    }

    /// Its signature is still the one of its key (ERC-1271).
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return _rawSignatureValidation(hash, signature) ? this.isValidSignature.selector : bytes4(0xffffffff);
    }
}
