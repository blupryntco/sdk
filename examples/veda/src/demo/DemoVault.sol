// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Approve {
    function approve(address spender, uint256 amount) external returns (bool);
}

/// @notice A stand-in for a Veda BoringVault and its ManagerWithMerkleVerification, for demos only. The strategist's
/// calls go through the same check as Veda's Manager: the decoder returns the addresses in the calldata, and the leaf
/// keccak256(abi.encodePacked(decoder, target, valueNonZero, selector, addresses)) must be in the owner's Merkle root.
contract DemoVault {
    address public immutable owner;
    address public immutable strategist;
    bytes32 public manageRoot;

    error NotOwner();
    error NotStrategist();
    error BadProof();

    event ManageRootSet(bytes32 root);

    constructor(address strategist_) {
        owner = msg.sender;
        strategist = strategist_;
    }

    function setManageRoot(bytes32 root) external {
        if (msg.sender != owner) revert NotOwner();
        manageRoot = root;
        emit ManageRootSet(root);
    }

    function approve(IERC20Approve token, address spender, uint256 amount) external {
        if (msg.sender != owner) revert NotOwner();
        token.approve(spender, amount);
    }

    function manage(bytes32[] calldata proof, address decoder, address target, bytes calldata data, uint256 value)
        external
        returns (bytes memory)
    {
        if (msg.sender != strategist) revert NotStrategist();

        bytes memory addresses = abi.decode(_call(decoder, data, 0, true), (bytes));
        bytes32 leaf = keccak256(abi.encodePacked(decoder, target, value > 0, bytes4(data[:4]), addresses));
        if (!_verify(proof, leaf)) revert BadProof();

        return _call(target, data, value, false);
    }

    receive() external payable {}

    function _verify(bytes32[] calldata proof, bytes32 leaf) internal view returns (bool) {
        bytes32 node = leaf;
        for (uint256 i; i < proof.length; ++i) {
            bytes32 sibling = proof[i];
            node = node < sibling ? keccak256(abi.encode(node, sibling)) : keccak256(abi.encode(sibling, node));
        }
        return node == manageRoot;
    }

    function _call(address target, bytes calldata data, uint256 value, bool isStatic)
        internal
        returns (bytes memory result)
    {
        bool ok;
        (ok, result) = isStatic ? target.staticcall(data) : target.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}
