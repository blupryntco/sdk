// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

library DemoLeaves {
    address constant WETH = 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14;
    address constant SWAP_ROUTER_02 = 0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E;
    bytes4 constant EXACT_INPUT_SINGLE = 0x04e45aaf;

    function buy(address decoder, address token, address vault) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(decoder, SWAP_ROUTER_02, false, EXACT_INPUT_SINGLE, WETH, token, vault));
    }
}
