// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";

import {DemoVault} from "../src/demo/DemoVault.sol";
import {ISwapRouter02} from "../test/ISwapRouter02.sol";
import {DemoLeaves} from "./DemoLeaves.sol";

/// @notice The strategist's swap through the demo vault: 0.001 WETH into the token.
contract DemoSwap is Script {
    uint256 constant AMOUNT = 0.001 ether;

    function run(DemoVault vault, address decoder, address token) external {
        bytes memory data = abi.encodeCall(
            ISwapRouter02.exactInputSingle,
            (ISwapRouter02.ExactInputSingleParams(DemoLeaves.WETH, token, 3000, address(vault), AMOUNT, 0, 0))
        );

        vm.broadcast();
        bytes memory result = vault.manage(new bytes32[](0), decoder, DemoLeaves.SWAP_ROUTER_02, data, 0);
        console.log("amountOut", abi.decode(result, (uint256)));
    }
}
