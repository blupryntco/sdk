// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ICredentialValidator, IIdentityRegistry} from "./IBlupryntAce.sol";

struct ExactInputSingleParams {
    address tokenIn;
    address tokenOut;
    uint24 fee;
    address recipient;
    uint256 amountIn;
    uint256 amountOutMinimum;
    uint160 sqrtPriceLimitX96;
}

struct ExactInputParams {
    bytes path;
    address recipient;
    uint256 amountIn;
    uint256 amountOutMinimum;
}

/// @notice Veda Manager decoder for Uniswap SwapRouter02. Swaps routed through it succeed only into tokens that
/// hold a valid Bluprynt KYI credential at execution time, so a revoked or expired credential blocks new allocations
/// into that token without a Merkle root update.
contract KyiSwapDecoder {
    bytes32 public constant KYI = keccak256("KYI");

    IIdentityRegistry public immutable assetIdentityRegistry;
    ICredentialValidator public immutable credentialRegistry;

    error NotKyiVerified(address token);
    error BadPath();

    constructor(IIdentityRegistry assetIdentityRegistry_, ICredentialValidator credentialRegistry_) {
        assetIdentityRegistry = assetIdentityRegistry_;
        credentialRegistry = credentialRegistry_;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external view returns (bytes memory) {
        _requireKyi(params.tokenOut);
        return abi.encodePacked(params.tokenIn, params.tokenOut, params.recipient);
    }

    function exactInput(ExactInputParams calldata params) external view returns (bytes memory addressesFound) {
        bytes calldata path = params.path;
        if (path.length < 43 || (path.length - 20) % 23 != 0) revert BadPath();

        uint256 i;
        for (; i + 20 < path.length; i += 23) {
            addressesFound = abi.encodePacked(addressesFound, address(bytes20(path[i:i + 20])));
        }
        address tokenOut = address(bytes20(path[i:i + 20]));
        _requireKyi(tokenOut);
        addressesFound = abi.encodePacked(addressesFound, tokenOut, params.recipient);
    }

    function isKyiVerified(address token) public view returns (bool) {
        bytes32 ccid = assetIdentityRegistry.getIdentity(token);
        return ccid != 0 && credentialRegistry.validate(ccid, KYI, "");
    }

    function _requireKyi(address token) internal view {
        if (!isKyiVerified(token)) revert NotKyiVerified(token);
    }
}
