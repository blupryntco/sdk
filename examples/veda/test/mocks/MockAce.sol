// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract MockIdentityRegistry {
    mapping(address => bytes32) internal identities;

    function setIdentity(address account, bytes32 ccid) external {
        identities[account] = ccid;
    }

    function getIdentity(address account) external view returns (bytes32) {
        return identities[account];
    }
}

contract MockCredentialRegistry {
    struct Credential {
        bool registered;
        uint40 expiresAt;
    }

    mapping(bytes32 => mapping(bytes32 => Credential)) internal credentials;

    function register(bytes32 ccid, bytes32 typeId, uint40 expiresAt) external {
        credentials[ccid][typeId] = Credential(true, expiresAt);
    }

    function remove(bytes32 ccid, bytes32 typeId) external {
        delete credentials[ccid][typeId];
    }

    function validate(bytes32 ccid, bytes32 typeId, bytes calldata) external view returns (bool) {
        Credential memory c = credentials[ccid][typeId];
        return c.registered && (c.expiresAt == 0 || c.expiresAt > block.timestamp);
    }
}

contract RevertingRegistry {
    function getIdentity(address) external pure returns (bytes32) {
        revert("down");
    }

    function validate(bytes32, bytes32, bytes calldata) external pure returns (bool) {
        revert("down");
    }
}
