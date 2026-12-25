// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract ManagerHarness {
    function verify(address decoder, bytes calldata targetData) external view returns (bytes memory) {
        (bool ok, bytes memory ret) = decoder.staticcall(targetData);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return abi.decode(ret, (bytes));
    }

    function leaf(address decoder, address target, bool valueNonZero, bytes4 selector, bytes memory packed)
        external
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(decoder, target, valueNonZero, selector, packed));
    }
}
