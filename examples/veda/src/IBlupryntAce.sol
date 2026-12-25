// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IIdentityRegistry {
    function getIdentity(address account) external view returns (bytes32);
}

interface ICredentialValidator {
    function validate(bytes32 ccid, bytes32 credentialTypeId, bytes calldata context) external view returns (bool);
}
