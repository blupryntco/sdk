// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

import {ICredentialValidator, IIdentityRegistry} from "../src/IBlupryntAce.sol";
import {ExactInputSingleParams, KyiSwapDecoder} from "../src/KyiSwapDecoder.sol";
import {DemoVault} from "../src/demo/DemoVault.sol";
import {ISwapRouter02} from "./ISwapRouter02.sol";
import {MockCredentialRegistry, MockIdentityRegistry} from "./mocks/MockAce.sol";

contract RecordingRouter {
    address public lastTokenOut;

    function exactInputSingle(ISwapRouter02.ExactInputSingleParams calldata params) external payable returns (uint256) {
        lastTokenOut = params.tokenOut;
        return params.amountIn;
    }
}

contract DemoVaultTest is Test {
    bytes32 constant KYI = keccak256("KYI");
    bytes32 constant CCID = bytes32("ccid-demo");
    address constant WETH = address(0xE7);
    address constant DEMO = address(0xDE30);
    address constant OTHER = address(0x07E4);
    address constant STRATEGIST = address(0x57A7);

    MockIdentityRegistry identities;
    MockCredentialRegistry credentials;
    KyiSwapDecoder decoder;
    RecordingRouter router;
    DemoVault vault;

    function setUp() public {
        identities = new MockIdentityRegistry();
        credentials = new MockCredentialRegistry();
        decoder = new KyiSwapDecoder(IIdentityRegistry(address(identities)), ICredentialValidator(address(credentials)));
        router = new RecordingRouter();
        vault = new DemoVault(STRATEGIST);

        identities.setIdentity(DEMO, CCID);
        identities.setIdentity(OTHER, CCID);
        credentials.register(CCID, KYI, 0);

        bytes32 buy = leaf(WETH, DEMO);
        bytes32 sell = leaf(DEMO, WETH);
        vault.setManageRoot(buy < sell ? keccak256(abi.encode(buy, sell)) : keccak256(abi.encode(sell, buy)));
    }

    function leaf(address tokenIn, address tokenOut) internal view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                address(decoder),
                address(router),
                false,
                ISwapRouter02.exactInputSingle.selector,
                tokenIn,
                tokenOut,
                address(vault)
            )
        );
    }

    function swap(address tokenIn, address tokenOut, address recipient) internal pure returns (bytes memory) {
        return abi.encodeCall(
            ISwapRouter02.exactInputSingle,
            (ISwapRouter02.ExactInputSingleParams(tokenIn, tokenOut, 3000, recipient, 1e15, 0, 0))
        );
    }

    function proofFor(bytes32 sibling) internal pure returns (bytes32[] memory proof) {
        proof = new bytes32[](1);
        proof[0] = sibling;
    }

    function test_swapIntoVerifiedToken_goesThrough() public {
        vm.prank(STRATEGIST);
        vault.manage(proofFor(leaf(DEMO, WETH)), address(decoder), address(router), swap(WETH, DEMO, address(vault)), 0);

        assertEq(router.lastTokenOut(), DEMO);
    }

    function test_revokedCredential_blocksTheSameSwap() public {
        credentials.remove(CCID, KYI);

        vm.prank(STRATEGIST);
        vm.expectRevert(abi.encodeWithSelector(KyiSwapDecoder.NotKyiVerified.selector, DEMO));
        vault.manage(proofFor(leaf(DEMO, WETH)), address(decoder), address(router), swap(WETH, DEMO, address(vault)), 0);
    }

    function test_revokedCredential_allowsAnExitIntoAVerifiedToken() public {
        credentials.remove(CCID, KYI);
        credentials.register(bytes32("ccid-weth"), KYI, 0);
        identities.setIdentity(WETH, bytes32("ccid-weth"));

        vm.prank(STRATEGIST);
        vault.manage(proofFor(leaf(WETH, DEMO)), address(decoder), address(router), swap(DEMO, WETH, address(vault)), 0);

        assertEq(router.lastTokenOut(), WETH);
    }

    function test_swapOffTheAllowlist_reverts() public {
        vm.prank(STRATEGIST);
        vm.expectRevert(DemoVault.BadProof.selector);
        vault.manage(
            proofFor(leaf(DEMO, WETH)), address(decoder), address(router), swap(WETH, OTHER, address(vault)), 0
        );
    }

    function test_otherRecipient_reverts() public {
        vm.prank(STRATEGIST);
        vm.expectRevert(DemoVault.BadProof.selector);
        vault.manage(proofFor(leaf(DEMO, WETH)), address(decoder), address(router), swap(WETH, DEMO, STRATEGIST), 0);
    }

    function test_onlyStrategistManages() public {
        vm.expectRevert(DemoVault.NotStrategist.selector);
        vault.manage(proofFor(leaf(DEMO, WETH)), address(decoder), address(router), swap(WETH, DEMO, address(vault)), 0);
    }

    function test_onlyOwnerSetsTheRoot() public {
        vm.prank(STRATEGIST);
        vm.expectRevert(DemoVault.NotOwner.selector);
        vault.setManageRoot(bytes32(0));
    }
}
