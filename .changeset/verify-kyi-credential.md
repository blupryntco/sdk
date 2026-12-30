---
"@bluprynt/sdk-registry": minor
"@bluprynt/sdk-chain-evm": minor
"@bluprynt/sdk-core": minor
"@bluprynt/sdk": minor
---

Add `verifyKyiCredential(caip19)` to `@bluprynt/sdk-registry`. It reads a token's KYI credential from Bluprynt's Chainlink ACE registries and follows it to the signed documents behind it and the wallet that controls the token. `evmKyi` can now read KYI credentials on-chain.

An EVM memo transfer whose record has no memo is now `unverifiable`. Before, it could match a transaction with empty calldata.
