// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";

import {ICredentialValidator, IIdentityRegistry} from "../src/IBlupryntAce.sol";
import {ExactInputParams, ExactInputSingleParams, KyiSwapDecoder} from "../src/KyiSwapDecoder.sol";
import {ISwapRouter02} from "./ISwapRouter02.sol";
import {ManagerHarness} from "./ManagerHarness.sol";
import {MockCredentialRegistry, MockIdentityRegistry, RevertingRegistry} from "./mocks/MockAce.sol";

contract KyiSwapDecoderTest is Test {
    bytes32 constant KYI = keccak256("KYI");
    bytes32 constant CCID_OUT = bytes32("ccid-out");
    uint24 constant FEE = 3000;

    address constant TOKEN_IN = address(0xA11CE);
    address constant MID = address(0xC0FFEE);
    address constant TOKEN_OUT = address(0xB0B);
    address constant RECIPIENT = address(0x7A017);
    address constant ROUTER = address(0x5A1);

    MockIdentityRegistry identities;
    MockCredentialRegistry credentials;
    KyiSwapDecoder decoder;
    ManagerHarness harness;

    function setUp() public {
        identities = new MockIdentityRegistry();
        credentials = new MockCredentialRegistry();
        decoder = new KyiSwapDecoder(IIdentityRegistry(address(identities)), ICredentialValidator(address(credentials)));
        harness = new ManagerHarness();

        identities.setIdentity(TOKEN_OUT, CCID_OUT);
        credentials.register(CCID_OUT, KYI, 0);
    }

    function single(address tokenOut) internal pure returns (ExactInputSingleParams memory) {
        return ExactInputSingleParams(TOKEN_IN, tokenOut, FEE, RECIPIENT, 1e18, 0, 0);
    }

    function routerSingle(address tokenOut) internal pure returns (ISwapRouter02.ExactInputSingleParams memory) {
        return ISwapRouter02.ExactInputSingleParams(TOKEN_IN, tokenOut, FEE, RECIPIENT, 1e18, 0, 0);
    }

    function multi(bytes memory path) internal pure returns (ExactInputParams memory) {
        return ExactInputParams(path, RECIPIENT, 1e18, 0);
    }

    function expectNotVerified(address token) internal {
        vm.expectRevert(abi.encodeWithSelector(KyiSwapDecoder.NotKyiVerified.selector, token));
    }

    function test_exactInputSingle_verified_returnsPackedAddresses() public view {
        assertEq(decoder.exactInputSingle(single(TOKEN_OUT)), abi.encodePacked(TOKEN_IN, TOKEN_OUT, RECIPIENT));
    }

    function test_exactInputSingle_noIdentity_reverts() public {
        identities.setIdentity(TOKEN_OUT, 0);
        expectNotVerified(TOKEN_OUT);
        decoder.exactInputSingle(single(TOKEN_OUT));
    }

    function test_removedCredential_reverts() public {
        credentials.remove(CCID_OUT, KYI);
        expectNotVerified(TOKEN_OUT);
        decoder.exactInputSingle(single(TOKEN_OUT));
    }

    function test_otherCredentialType_reverts() public {
        credentials.remove(CCID_OUT, KYI);
        credentials.register(CCID_OUT, keccak256("LICENSE"), 0);
        expectNotVerified(TOKEN_OUT);
        decoder.exactInputSingle(single(TOKEN_OUT));
    }

    function test_zeroCcidWithCredential_reverts() public {
        identities.setIdentity(TOKEN_OUT, 0);
        credentials.register(0, KYI, 0);
        expectNotVerified(TOKEN_OUT);
        decoder.exactInputSingle(single(TOKEN_OUT));
    }

    function test_expiry_passesBeforeAndRevertsAt() public {
        uint40 expiresAt = uint40(block.timestamp + 1 days);
        credentials.register(CCID_OUT, KYI, expiresAt);

        vm.warp(expiresAt - 1);
        decoder.exactInputSingle(single(TOKEN_OUT));

        vm.warp(expiresAt);
        expectNotVerified(TOKEN_OUT);
        decoder.exactInputSingle(single(TOKEN_OUT));
    }

    function test_unverifiedTokenIn_passes() public view {
        assertEq(identities.getIdentity(TOKEN_IN), bytes32(0));
        assertEq(decoder.exactInputSingle(single(TOKEN_OUT)), abi.encodePacked(TOKEN_IN, TOKEN_OUT, RECIPIENT));
    }

    function test_revertingRegistry_failsClosed() public {
        RevertingRegistry down = new RevertingRegistry();
        KyiSwapDecoder broken =
            new KyiSwapDecoder(IIdentityRegistry(address(down)), ICredentialValidator(address(down)));
        vm.expectRevert(bytes("down"));
        broken.exactInputSingle(single(TOKEN_OUT));
    }

    function test_exactInput_checksLastToken() public view {
        bytes memory path = abi.encodePacked(TOKEN_IN, FEE, MID, FEE, TOKEN_OUT);
        assertEq(decoder.exactInput(multi(path)), abi.encodePacked(TOKEN_IN, MID, TOKEN_OUT, RECIPIENT));
    }

    function test_exactInput_unverifiedLastToken_reverts() public {
        bytes memory path = abi.encodePacked(TOKEN_OUT, FEE, MID);
        expectNotVerified(MID);
        decoder.exactInput(multi(path));
    }

    function test_exactInput_malformedPath_reverts() public {
        vm.expectRevert(KyiSwapDecoder.BadPath.selector);
        decoder.exactInput(multi(""));

        vm.expectRevert(KyiSwapDecoder.BadPath.selector);
        decoder.exactInput(multi(abi.encodePacked(TOKEN_OUT)));

        vm.expectRevert(KyiSwapDecoder.BadPath.selector);
        decoder.exactInput(multi(abi.encodePacked(TOKEN_IN, FEE, TOKEN_OUT, uint8(0))));
    }

    function test_selectors() public pure {
        assertEq(KyiSwapDecoder.exactInputSingle.selector, ISwapRouter02.exactInputSingle.selector);
        assertEq(KyiSwapDecoder.exactInputSingle.selector, bytes4(0x04e45aaf));
        assertEq(KyiSwapDecoder.exactInput.selector, ISwapRouter02.exactInput.selector);
        assertEq(KyiSwapDecoder.exactInput.selector, bytes4(0xb858183f));
    }

    function test_harness_leafProves() public {
        bytes memory packed =
            harness.verify(address(decoder), abi.encodeCall(ISwapRouter02.exactInputSingle, (routerSingle(TOKEN_OUT))));
        bytes32 root = harness.leaf(address(decoder), ROUTER, false, bytes4(0x04e45aaf), packed);

        assertEq(
            root,
            keccak256(
                abi.encodePacked(address(decoder), ROUTER, false, bytes4(0x04e45aaf), TOKEN_IN, TOKEN_OUT, RECIPIENT)
            )
        );

        address otherOut = address(0xD00D);
        identities.setIdentity(otherOut, bytes32("ccid-other"));
        credentials.register(bytes32("ccid-other"), KYI, 0);
        bytes memory otherPacked =
            harness.verify(address(decoder), abi.encodeCall(ISwapRouter02.exactInputSingle, (routerSingle(otherOut))));
        assertTrue(harness.leaf(address(decoder), ROUTER, false, bytes4(0x04e45aaf), otherPacked) != root);
    }

    function test_harness_bubblesRevert() public {
        address unverified = address(0xBAD);
        expectNotVerified(unverified);
        harness.verify(address(decoder), abi.encodeCall(ISwapRouter02.exactInputSingle, (routerSingle(unverified))));
    }

    function test_harness_droneSuffix_ignored() public view {
        bytes memory data = abi.encodeCall(ISwapRouter02.exactInputSingle, (routerSingle(TOKEN_OUT)));
        bytes memory suffixed = abi.encodePacked(data, bytes20(address(0xD0)), bytes4(0x12345678));
        assertEq(harness.verify(address(decoder), suffixed), harness.verify(address(decoder), data));
    }
}
