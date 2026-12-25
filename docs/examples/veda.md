# Veda strategist guardrail

A decoder for Veda's `ManagerWithMerkleVerification` that lets a strategist swap only into tokens that hold a valid Bluprynt KYI credential. The source is in [`examples/veda`](https://github.com/blupryntco/sdk/tree/main/examples/veda).

## What it does

In a Veda vault, the Merkle root already pins which tokens a strategist may swap into. Changing that list means a root update, usually by an owner multisig and often behind a timelock.

This decoder adds a live condition on top of that list. A swap routed through it succeeds only if the output token holds a valid Bluprynt KYI credential at execution time. If Bluprynt revokes the credential, or it expires, new allocations into that token stop from the next block. No root update is needed.

## How Veda calls a decoder

For every call in a batch, the [BoringVault](https://github.com/Se7en-Seas/boring-vault) Manager asks a decoder contract which addresses the calldata touches:

```solidity
abi.decode(decoderAndSanitizer.functionStaticCall(targetData), (bytes))
```

It hashes those addresses, together with the decoder, the target, the value flag and the selector, into a leaf, and checks the leaf against the vault's Merkle root.

- If the decoder reverts, the whole batch reverts.
- The decoder is part of the leaf, so each leaf picks its decoder.
- A selector with no leaf is denied.

## The decoder

`KyiSwapDecoder` checks the output token in three steps:

1. `getIdentity(token)` on Bluprynt's asset IdentityRegistry returns the token's ccid.
2. A zero ccid means no identity, and the swap reverts.
3. `validate(ccid, keccak256("KYI"), "")` on Bluprynt's CredentialRegistry must return `true`. It returns `false` when the credential is missing, of another type, or expired.

On failure the decoder reverts with `NotKyiVerified(token)`.

Only the output token is checked. Selling a token that has lost its credential stays possible, so the strategist can exit a position.

The decoder covers Uniswap's SwapRouter02:

| Function | Selector | Checked token | Returned addresses |
| --- | --- | --- | --- |
| `exactInputSingle` | `0x04e45aaf` | `tokenOut` | `tokenIn`, `tokenOut`, `recipient` |
| `exactInput` | `0xb858183f` | last token in `path` | every token in `path`, `recipient` |

Veda's own Uniswap decoder targets the original SwapRouter, whose selectors differ (`0x414bf389`, `0xc04b8d59`). That router isn't covered.

## Add leaves for it

Deploy the decoder with the registry addresses for your chain. `check.ts`, below, prints them:

```sh
forge create src/KyiSwapDecoder.sol:KyiSwapDecoder \
  --rpc-url $RPC_URL --private-key $PRIVATE_KEY \
  --constructor-args <assetIdentityRegistry> <credentialRegistry>
```

Then add one leaf per allowed swap pair, with the vault as the recipient:

```solidity
keccak256(abi.encodePacked(decoder, router, false, bytes4(0x04e45aaf), tokenIn, tokenOut, vault))
```

Build the tree with Veda's `MerkleTreeHelper`, in boring-vault's `test/resources`. A swap that sends ETH (`msg.value > 0`) needs its own leaf, with `valueNonZero = true`.

## Check tokens from off-chain

`check.ts` finds Bluprynt's ACE registries for a chain with [`client.listRegistries()`](/sdk/api-client#list-registries), then runs the decoder's check with viem:

```sh
pnpm build
BLUPRYNT_API_KEY=… RPC_URL=… node examples/veda/src/check.ts eip155:11155111 0xToken1 0xToken2
```

```text
Asset identity registry: 0x…
Credential registry:     0x…

0xToken1  0x3f2a…  KYI verified
0xToken2  -        not verified (no identity)
```

It exits with `0` when every token is verified, `2` when one isn't, and `1` on bad input or a failed lookup.

## Trust assumptions and limits

- **Fail-closed.** If a registry reverts, for example after an upgrade, every swap through this decoder reverts, exits included.
- **Bluprynt controls the registries.** They are upgradeable (UUPS) proxies, and Bluprynt's owner key can upgrade them.
- **The registries map addresses, not chains.** The asset IdentityRegistry maps an address to a ccid with no chain id. An address verified on one chain can also be registered in another chain's registry, where the same address may hold a different contract. Before you add a leaf, confirm that the token was verified on the chain the vault runs on.
- **Verified means the address maps to a KYI-verified asset, not that it is the asset's token.** The asset's wallets are registered under the same ccid, so they pass the check too. Confirm the token address itself before you add a leaf.
- **Only calls with the token in the calldata are covered.** Leaves for other protocols aren't gated by this decoder.
- **ETH-in swaps** need their own leaf with `valueNonZero = true`.
