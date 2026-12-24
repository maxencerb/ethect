// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// The operators of two standards: that of an ERC-777, who may take the whole balance, and that of an
/// ERC-6909, who may take every id. Neither has `isApprovedForAll`, and the first names the operator first.
contract Operators {
    mapping(address operator => mapping(address holder => bool)) public isOperatorFor;
    mapping(address owner => mapping(address operator => bool)) public isOperator;

    event AuthorizedOperator(address indexed operator, address indexed holder);
    event RevokedOperator(address indexed operator, address indexed holder);
    event OperatorSet(address indexed owner, address indexed operator, bool approved);

    function authorizeOperator(address operator) external {
        isOperatorFor[operator][msg.sender] = true;
        emit AuthorizedOperator(operator, msg.sender);
    }

    function revokeOperator(address operator) external {
        isOperatorFor[operator][msg.sender] = false;
        emit RevokedOperator(operator, msg.sender);
    }

    function setOperator(address operator, bool approved) external returns (bool) {
        isOperator[msg.sender][operator] = approved;
        emit OperatorSet(msg.sender, operator, approved);
        return true;
    }
}
