---
"@bluprynt/sdk-chain-solana": minor
---

Re-check Solana memo transfers at `"now"`: the transaction succeeded, the sender signed it, and an SPL Memo instruction carries exactly the stored memo. A transaction the RPC doesn't have is `unverifiable`, not `invalid`.
