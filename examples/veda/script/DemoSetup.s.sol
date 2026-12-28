// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";

import {DemoToken} from "../src/demo/DemoToken.sol";
import {DemoVault, IERC20Approve} from "../src/demo/DemoVault.sol";
import {DemoLeaves} from "./DemoLeaves.sol";

interface IWETH9 {
    function deposit() external payable;
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

interface INonfungiblePositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)
        external
        payable
        returns (address pool);

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
}

/// @notice Sets up a Sepolia demo: a token, a Uniswap v3 pool against WETH, and a vault whose root has one leaf,
/// WETH -> token through the given KyiSwapDecoder. The broadcaster is the vault's owner and strategist.
contract DemoSetup is Script {
    address constant WETH = DemoLeaves.WETH;
    INonfungiblePositionManager constant POSITIONS =
        INonfungiblePositionManager(0x1238536071E1c677A632429e3655c799b22cDA52);
    uint24 constant FEE = 3000;
    int24 constant MAX_TICK = 887220;
    uint160 constant ONE_TO_ONE = 79228162514264337593543950336;
    uint256 constant POOL_LIQUIDITY = 0.01 ether;
    uint256 constant VAULT_WETH = 0.005 ether;

    function run(address decoder) external {
        vm.startBroadcast();
        address me = msg.sender;

        DemoToken token = new DemoToken(1_000_000 ether);
        DemoVault vault = new DemoVault(me);

        (address token0, address token1) = address(token) < WETH ? (address(token), WETH) : (WETH, address(token));
        address pool = POSITIONS.createAndInitializePoolIfNecessary(token0, token1, FEE, ONE_TO_ONE);

        IWETH9(WETH).deposit{value: POOL_LIQUIDITY + VAULT_WETH}();
        IWETH9(WETH).approve(address(POSITIONS), POOL_LIQUIDITY);
        token.approve(address(POSITIONS), POOL_LIQUIDITY);
        POSITIONS.mint(
            INonfungiblePositionManager.MintParams(
                token0,
                token1,
                FEE,
                -MAX_TICK,
                MAX_TICK,
                POOL_LIQUIDITY,
                POOL_LIQUIDITY,
                0,
                0,
                me,
                block.timestamp + 1 hours
            )
        );

        IWETH9(WETH).transfer(address(vault), VAULT_WETH);
        vault.approve(IERC20Approve(WETH), DemoLeaves.SWAP_ROUTER_02, type(uint256).max);
        vault.setManageRoot(DemoLeaves.buy(decoder, address(token), address(vault)));

        vm.stopBroadcast();

        console.log("token", address(token));
        console.log("pool ", pool);
        console.log("vault", address(vault));
    }
}
