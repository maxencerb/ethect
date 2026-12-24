// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A claim of the state of the L2, as the registry, the portal and an app read one of Base. Written
/// for the example: nobody has to prove it nor to post a bond, and anyone can refuse it.
///
/// The factory makes a copy per claim. It puts who made it, the claim, the hash of a block of
/// Ethereum and the number of a block of the L2 after the data of each call, then their length with its own two bytes.
contract DisputeGame {
    enum Status {
        InProgress,
        ChallengerWins,
        DefenderWins
    }

    uint64 private constant DURATION = 5 days;
    uint32 private immutable TYPE;
    address public immutable anchorStateRegistry;

    uint64 public createdAt;
    uint64 public resolvedAt;
    Status public status;
    bool public constant wasRespectedGameTypeWhenCreated = true;
    uint256 public constant counteredByIntermediateRootIndexPlusOne = 0;

    constructor(uint32 gameType_, address registry) {
        TYPE = gameType_;
        anchorStateRegistry = registry;
    }

    function initialize() external payable {
        require(createdAt == 0, "made already");
        createdAt = uint64(block.timestamp);
    }

    function gameType() public view returns (uint32) {
        return TYPE;
    }

    function gameCreator() external pure returns (address) {
        return address(bytes20(word(0)));
    }

    function rootClaim() public pure returns (bytes32) {
        return word(20);
    }

    function l1Head() external pure returns (bytes32) {
        return word(52);
    }

    function l2SequenceNumber() public pure returns (uint256) {
        return uint256(word(84));
    }

    function extraData() public pure returns (bytes memory) {
        return abi.encode(l2SequenceNumber());
    }

    function gameData() external view returns (uint32, bytes32, bytes memory) {
        return (gameType(), rootClaim(), extraData());
    }

    function expectedResolution() public view returns (uint64) {
        return createdAt + DURATION;
    }

    /// Settles a claim that nobody refused in time.
    function resolve() external returns (Status) {
        require(block.timestamp >= expectedResolution(), "too early");
        return settle(Status.DefenderWins);
    }

    /// Says that the claim is false, as a dispute that was won does.
    function refuse() external returns (Status) {
        return settle(Status.ChallengerWins);
    }

    function settle(Status outcome) private returns (Status) {
        require(status == Status.InProgress, "settled already");
        resolvedAt = uint64(block.timestamp);
        return status = outcome;
    }

    function word(uint256 offset) private pure returns (bytes32 value) {
        assembly {
            let length := shr(240, calldataload(sub(calldatasize(), 2)))
            value := calldataload(add(sub(calldatasize(), length), offset))
        }
    }
}
