import type {
  KyiAuthority,
  KyiToken,
  KyiTokenLookupItem,
  KyiVerification,
} from "@bluprynt/sdk-core";
import {
  type Address,
  address,
  generateKeyPair,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase58Decoder,
  getBase64Decoder,
  type ReadonlyUint8Array,
  signBytes,
  some,
} from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  AccountState,
  getMintEncoder,
  getMultisigEncoder,
  getTokenEncoder,
  type MintArgs,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "@solana-program/token-2022";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkKyiAuthority,
  checkKyiVerification,
  verifyKyiResponse,
  verifyKyiToken,
} from "./kyi.js";

const keys = await generateKeyPair();
const wallet = await getAddressFromPublicKey(keys.publicKey);
const mint = await getAddressFromPublicKey((await generateKeyPair()).publicKey);

const solToken: KyiToken = {
  caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${mint}`,
  caip2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
  chain_slug: "solana",
  address: mint,
  standard: null,
  decimals: null,
  verified_at: null,
};

const authority: KyiAuthority = {
  type: "owner",
  address: wallet,
  account_type: "regular",
  signers: [],
  threshold: null,
  observed_at: null,
};

const verification = (
  method: KyiVerification["method"],
  a: KyiAuthority = authority,
): KyiVerification => ({
  verified_at: "2026-10-01T00:00:00Z",
  expires_at: null,
  wallet_address: wallet,
  authority: a,
  method,
});

const encode = (text: string) => new TextEncoder().encode(text);

async function sign(data: Uint8Array) {
  return getBase58Decoder().decode(await signBytes(keys.privateKey, data));
}

function offchain(message: string) {
  const body = encode(message);
  return Uint8Array.from([
    0xff,
    ...encode("solana offchain"),
    0,
    0,
    body.length & 0xff,
    body.length >> 8,
    ...body,
  ]);
}

const rawVerification = async (
  message: string,
  signedMessage = message,
  a: KyiAuthority = authority,
) =>
  verification(
    {
      type: "signature",
      scheme: "solana_raw",
      message,
      signature: await sign(encode(signedMessage)),
      signer_public_key: null,
    },
    a,
  );

const lookupItem = (verifications: KyiVerification[]): KyiTokenLookupItem => ({
  token: solToken,
  asset: {
    slug: null,
    name: null,
    symbol: null,
    description: null,
    website_url: null,
    whitepaper_url: null,
  },
  issuer: null,
  kyi_verified: true,
  verifications,
  authorities: [authority],
});

const offchainVerification = async (
  scheme: "solana_raw" | "solana_offchain_v0" | null,
  message = "hello",
) =>
  verification({
    type: "signature",
    scheme,
    message,
    signature: await sign(offchain(message)),
    signer_public_key: null,
  });

function offchainSigners(message: string) {
  const body = encode(message);
  return Uint8Array.from([
    0xff,
    ...encode("solana offchain"),
    0,
    ...new Uint8Array(32),
    0,
    1,
    ...getAddressEncoder().encode(wallet),
    body.length & 0xff,
    body.length >> 8,
    ...body,
  ]);
}

const offchainSignersVerification = async (
  scheme: "solana_offchain_v0" | "solana_offchain_v0_signers" | null,
  message = "hello",
) =>
  verification({
    type: "signature",
    scheme,
    message,
    signature: await sign(offchainSigners(message)),
    signer_public_key: null,
  });

const proofOf = async (v: KyiVerification) => {
  const check = await checkKyiVerification(v, solToken);
  expect(check.at).toEqual({});
  if (!check.proof) throw new Error("verification without a proof");
  return check.proof;
};

describe("solana KYI signatures", () => {
  it("accepts a valid solana_raw signature", async () => {
    const check = await checkKyiVerification(
      await rawVerification("hello"),
      solToken,
    );
    expect(check.proof?.status).toBe("valid");
    expect(check.method).toBe("signature:solana_raw");
  });

  it("accepts a valid solana_offchain_v0 signature", async () => {
    const check = await proofOf(
      await offchainVerification("solana_offchain_v0"),
    );
    expect(check.status).toBe("valid");
  });

  it("accepts a valid solana_offchain_v0_signers signature", async () => {
    const check = await proofOf(
      await offchainSignersVerification("solana_offchain_v0_signers"),
    );
    expect(check.status).toBe("valid");
  });

  it("rejects a full-header signature checked as solana_offchain_v0", async () => {
    const check = await proofOf(
      await offchainSignersVerification("solana_offchain_v0"),
    );
    expect(check.status).toBe("invalid");
  });

  it("matches an unrecorded full-header scheme", async () => {
    const check = await proofOf(await offchainSignersVerification(null));
    expect(check.status).toBe("valid");
    expect(check.steps.map((s) => s.check).join()).toContain(
      "matched solana_offchain_v0_signers",
    );
  });

  it("rejects a non-ASCII message under solana_offchain_v0_signers", async () => {
    const check = await proofOf(
      await offchainSignersVerification("solana_offchain_v0_signers", "héllo"),
    );
    expect(check.status).toBe("invalid");
  });

  it("rejects an off-chain signature checked as raw", async () => {
    const check = await proofOf(await offchainVerification("solana_raw"));
    expect(check.status).toBe("invalid");
  });

  it("rejects a signature over a different message", async () => {
    const check = await proofOf(await rawVerification("hello", "goodbye"));
    expect(check.status).toBe("invalid");
  });

  it("matches an unrecorded scheme", async () => {
    const check = await proofOf(await offchainVerification(null));
    expect(check.status).toBe("valid");
    expect(check.steps.map((s) => s.check).join()).toContain(
      "matched solana_offchain_v0",
    );
  });

  it("compares Solana addresses exactly", async () => {
    const i = [...wallet].findIndex((c) => c.toLowerCase() !== c.toUpperCase());
    const letter = wallet.charAt(i);
    const flipped =
      wallet.slice(0, i) +
      (letter === letter.toLowerCase()
        ? letter.toUpperCase()
        : letter.toLowerCase()) +
      wallet.slice(i + 1);
    const base = await rawVerification("hello");
    const check = await proofOf({
      ...base,
      authority: { ...authority, address: flipped },
    });
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe(
      "wallet is the authority or one of its signers failed",
    );
  });

  it("does not support amount transfers on Solana", async () => {
    const transfer = verification({
      type: "transfer",
      kind: "amount",
      caip2: solToken.caip2,
      transaction_hash: "sig",
      sender: wallet,
      recipient: null,
      asset: `${solToken.caip2}/slip44:501`,
      amount: "1",
    });
    const check = await proofOf(transfer);
    expect(check.status).toBe("unverifiable");
    expect(check.reason).toBe("transfer:amount is not supported on Solana");
    const now = await checkKyiVerification(transfer, solToken, {
      rpcUrls: { [solToken.caip2]: "https://rpc.test" },
      at: ["now"],
    });
    expect(now.at.now?.status).toBe("unverifiable");
  });

  it("verifyKyiResponse routes a Solana token", async () => {
    const item = lookupItem([await rawVerification("hello")]);
    const report = await verifyKyiResponse({
      kyi_verified: true,
      data: [item],
    });
    expect(report.verified).toBe(true);
    expect((await checkKyiAuthority(authority, solToken)).at).toEqual({});
  });
});

const rpcUrls = { [solToken.caip2]: "https://rpc.test" };
const randomAddress = async () =>
  getAddressFromPublicKey((await generateKeyPair()).publicKey);
const mintAuthority = await randomAddress();
const freezeAuthority = await randomAddress();

type StubbedAccount = { owner: Address; data: ReadonlyUint8Array } | null;

function stubAccounts(
  accounts: Record<string, StubbedAccount>,
  transactions: Record<string, unknown> = {},
) {
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const { id, method, params } = JSON.parse(init.body as string);
    if (method === "getTransaction") {
      expect({ commitment: "finalized", ...params[1] }).toEqual({
        commitment: "finalized",
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 0,
      });
      const result = transactions[params[0]] ?? null;
      return Response.json({ jsonrpc: "2.0", id, result });
    }
    expect(method).toBe("getAccountInfo");
    const account = accounts[params[0]] ?? null;
    return Response.json({
      jsonrpc: "2.0",
      id,
      result: {
        context: { slot: 1 },
        value: account && {
          data: [getBase64Decoder().decode(account.data), "base64"],
          owner: account.owner,
          executable: false,
          lamports: 1,
          rentEpoch: 0,
          space: account.data.length,
        },
      },
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const mintAccount = (
  args: Partial<MintArgs> = {},
  owner: Address = TOKEN_PROGRAM_ADDRESS,
): StubbedAccount => ({
  owner,
  data: getMintEncoder().encode({
    mintAuthority,
    supply: 1n,
    decimals: 6,
    isInitialized: true,
    freezeAuthority,
    extensions: null,
    ...args,
  }),
});

const SYSTEM_PROGRAM = address("11111111111111111111111111111111");
const multisigAddress = await randomAddress();
const signers = [await randomAddress(), await randomAddress()];
const multisigAccount = (
  m = 2,
  owner: Address = TOKEN_PROGRAM_ADDRESS,
): StubbedAccount => ({
  owner,
  data: getMultisigEncoder().encode({
    m,
    n: signers.length,
    isInitialized: true,
    signers: [...signers, ...Array(11 - signers.length).fill(SYSTEM_PROGRAM)],
  }),
});

const authorityOf = (
  type: string,
  address: string,
  extra: Partial<KyiAuthority> = {},
): KyiAuthority => ({ ...authority, type, address, ...extra });

const checkAuthority = async (a: KyiAuthority) => {
  const check = await checkKyiAuthority(a, solToken, { rpcUrls, at: ["now"] });
  if (!check.at.now) throw new Error("no result now");
  return check.at.now;
};

const HISTORICAL = "Solana RPC cannot read historical account state";

describe("solana KYI authority checks", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("confirms the mint authority", async () => {
    stubAccounts({ [mint]: mintAccount() });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("valid");
    expect(check.steps.every((s) => s.via === "rpc")).toBe(true);
    expect(check.position).toEqual({ slot: "1" });
  });

  it("makes no RPC call by default", async () => {
    const fetch = stubAccounts({ [mint]: mintAccount() });
    const mintAuthorityClaim = authorityOf("mint_authority", wallet);
    const report = await verifyKyiToken({
      ...lookupItem([
        await rawVerification("hello", "hello", mintAuthorityClaim),
      ]),
      authorities: [mintAuthorityClaim],
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(report.checks.map((c) => c.at)).toEqual([{}, {}]);
    expect(report.evidence).toBe("confirmed");
  });

  it("checks a verification's mint authority now", async () => {
    stubAccounts({ [mint]: mintAccount({ mintAuthority: wallet }) });
    const mintAuthorityClaim = authorityOf("mint_authority", wallet);
    const check = await checkKyiVerification(
      await rawVerification("hello", "hello", mintAuthorityClaim),
      solToken,
      { rpcUrls, at: ["now"] },
    );
    expect(check.at.now).toMatchObject({
      status: "valid",
      position: { slot: "1" },
    });
    expect(check.at.now?.steps.map((s) => s.check)).toContain("mint authority");
  });

  it("cannot read past account state", async () => {
    const fetch = stubAccounts({ [mint]: mintAccount() });
    const mintAuthorityClaim = authorityOf("mint_authority", wallet);
    const report = await verifyKyiToken(
      {
        ...lookupItem([
          await rawVerification("hello", "hello", mintAuthorityClaim),
        ]),
        authorities: [mintAuthorityClaim],
      },
      { rpcUrls, at: ["verified", new Date("2026-10-02T00:00:00Z")] },
    );
    expect(fetch).not.toHaveBeenCalled();
    for (const check of report.checks) {
      expect(check.at["2026-10-02T00:00:00.000Z"]?.reason).toBe(HISTORICAL);
    }
    expect(report.checks[0]?.at.verified?.reason).toBe(HISTORICAL);
    expect(report.checks[1]?.at.verified?.reason).toBe("no recorded moment");
  });

  it("rejects a different mint authority", async () => {
    stubAccounts({ [mint]: mintAccount() });
    const check = await checkAuthority(
      authorityOf("mint_authority", freezeAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("mint authority failed");
  });

  it("rejects a mint with no freeze authority", async () => {
    stubAccounts({ [mint]: mintAccount({ freezeAuthority: null }) });
    const check = await checkAuthority(
      authorityOf("freeze_authority", freezeAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("freeze authority failed");
  });

  it("reads authorities from a Token-2022 mint with extensions", async () => {
    stubAccounts({
      [mint]: mintAccount(
        {
          extensions: some([
            { __kind: "MintCloseAuthority", closeAuthority: mintAuthority },
          ]),
        },
        TOKEN_2022_PROGRAM_ADDRESS,
      ),
    });
    const check = await checkAuthority(
      authorityOf("freeze_authority", freezeAuthority),
    );
    expect(check.status).toBe("valid");
  });

  it("rejects a token account at the mint address", async () => {
    stubAccounts({
      [mint]: {
        owner: TOKEN_PROGRAM_ADDRESS,
        data: getTokenEncoder().encode({
          mint: freezeAuthority,
          owner: mintAuthority,
          amount: 1n,
          delegate: null,
          state: AccountState.Initialized,
          isNative: null,
          delegatedAmount: 0n,
          closeAuthority: null,
          extensions: null,
        }),
      },
    });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("account is a token mint failed");
  });

  it("rejects an uninitialized mint", async () => {
    stubAccounts({ [mint]: mintAccount({ isInitialized: false }) });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("account is a token mint failed");
    expect(check.steps.map((s) => s.check)).not.toContain("mint authority");
  });

  it("rejects a Token-2022 token account at the mint address", async () => {
    stubAccounts({
      [mint]: {
        owner: TOKEN_2022_PROGRAM_ADDRESS,
        data: getTokenEncoder().encode({
          mint: freezeAuthority,
          owner: mintAuthority,
          amount: 1n,
          delegate: null,
          state: AccountState.Initialized,
          isNative: null,
          delegatedAmount: 0n,
          closeAuthority: null,
          extensions: some([{ __kind: "ImmutableOwner" }]),
        }),
      },
    });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("account is a token mint failed");
  });

  it("rejects a multisig at the mint address", async () => {
    stubAccounts({ [mint]: multisigAccount() });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("account is a token mint failed");
  });

  it("rejects a missing mint account", async () => {
    stubAccounts({});
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("mint account exists failed");
  });

  it("rejects a mint owned by another program", async () => {
    stubAccounts({ [mint]: mintAccount({}, wallet) });
    const check = await checkAuthority(
      authorityOf("mint_authority", mintAuthority),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("mint is owned by a token program failed");
  });

  it("confirms multisig signers and threshold", async () => {
    stubAccounts({
      [mint]: mintAccount({ mintAuthority: multisigAddress }),
      [multisigAddress]: multisigAccount(),
    });
    const check = await checkAuthority(
      authorityOf("mint_authority", multisigAddress, {
        account_type: "multisig",
        signers: [...signers].reverse(),
        threshold: 2,
      }),
    );
    expect(check.status).toBe("valid");
  });

  it("rejects a multisig threshold mismatch", async () => {
    stubAccounts({ [multisigAddress]: multisigAccount() });
    const check = await checkAuthority(
      authorityOf("controlled_by", multisigAddress, {
        account_type: "multisig",
        signers,
        threshold: 1,
      }),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("multisig threshold failed");
  });

  const multisigClaim = () =>
    authorityOf("controlled_by", multisigAddress, {
      account_type: "multisig",
      signers,
      threshold: 2,
    });

  it("rejects a multisig owned by another program", async () => {
    stubAccounts({ [multisigAddress]: multisigAccount(2, wallet) });
    const check = await checkAuthority(multisigClaim());
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("multisig is owned by a token program failed");
  });

  it("rejects an account that is not a multisig", async () => {
    stubAccounts({ [multisigAddress]: mintAccount() });
    const check = await checkAuthority(multisigClaim());
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("account is a token multisig failed");
  });

  it("rejects a missing multisig account", async () => {
    stubAccounts({});
    const check = await checkAuthority(
      authorityOf("controlled_by", multisigAddress, {
        account_type: "multisig",
        signers,
        threshold: 2,
      }),
    );
    expect(check.reason).toBe("multisig account exists failed");
  });

  it("does not check unknown authority types", async () => {
    const check = await checkAuthority(authorityOf("controlled_by", wallet));
    expect(check.status).toBe("unverifiable");
    expect(check.reason).toBe("no Solana check for controlled_by");
  });

  it("treats prototype property names as unknown authority types", async () => {
    for (const type of ["constructor", "toString"]) {
      const check = await checkAuthority(authorityOf(type, wallet));
      expect(check.status).toBe("unverifiable");
      expect(check.reason).toBe(`no Solana check for ${type}`);
    }
  });

  it("throws when no RPC is configured", async () => {
    await expect(
      checkKyiAuthority(
        authorityOf("mint_authority", mintAuthority),
        solToken,
        {
          at: ["now"],
        },
      ),
    ).rejects.toThrow(`RPC not configured for ${solToken.caip2}`);
  });

  it("throws on transport errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 500 })),
    );
    await expect(
      checkAuthority(authorityOf("mint_authority", mintAuthority)),
    ).rejects.toThrow();
  });
});

const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const LEGACY_MEMO_PROGRAM = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const MEMO = "Bluprynt KYI verification: Example 01JYHX36H99B8DRAK2R5NFXKFY";
const TX = "memo-transaction";

const memoInstruction = (memo = MEMO, programId = MEMO_PROGRAM) => ({
  parsed: memo,
  program: "spl-memo",
  programId,
  stackHeight: 1,
});

const memoTransaction = ({
  signer = wallet as string,
  instructions = [memoInstruction()] as unknown[],
  innerInstructions = [] as unknown[],
  err = null as unknown,
} = {}) => ({
  blockTime: 1751390112,
  slot: 350453590,
  version: "legacy",
  meta: { err, innerInstructions },
  transaction: {
    message: {
      accountKeys: [
        { pubkey: signer, signer: true, source: "transaction", writable: true },
        {
          pubkey: wallet,
          signer: signer === wallet,
          source: "transaction",
          writable: false,
        },
      ],
      instructions,
      recentBlockhash: mint,
    },
    signatures: [TX],
  },
});

const memoAuthority = authorityOf("mint_authority", wallet);
const memoVerification = (
  extra: { caip2?: string | null; sender?: string } = {},
) =>
  verification(
    {
      type: "transfer",
      kind: "memo",
      caip2: solToken.caip2,
      transaction_hash: TX,
      sender: wallet,
      recipient: null,
      memo: MEMO,
      ...extra,
    },
    memoAuthority,
  );

const checkMemo = async (transaction: unknown, v = memoVerification()) => {
  stubAccounts(
    { [mint]: mintAccount({ mintAuthority: wallet }) },
    { [TX]: transaction },
  );
  const { at } = await checkKyiVerification(v, solToken, {
    rpcUrls,
    at: ["now"],
  });
  if (!at.now) throw new Error("no result now");
  return at.now;
};

describe("solana KYI memo transfers", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("confirms a token backed by a memo transfer now", async () => {
    stubAccounts(
      { [mint]: mintAccount({ mintAuthority: wallet }) },
      { [TX]: memoTransaction() },
    );
    const report = await verifyKyiToken(
      { ...lookupItem([memoVerification()]), authorities: [memoAuthority] },
      { rpcUrls, at: ["now"] },
    );
    expect(report.at.now?.evidence).toBe("confirmed");
    const now = report.checks[0]?.at.now;
    expect(now?.steps.map(({ check, via }) => [check, via])).toEqual([
      ["claimed sender is the wallet", "offline"],
      ["transaction succeeded", "rpc"],
      ["transaction is signed by the sender", "rpc"],
      ["transaction carries the memo", "rpc"],
      ["mint account exists", "rpc"],
      ["mint is owned by a token program", "rpc"],
      ["account is a token mint", "rpc"],
      ["mint authority", "rpc"],
    ]);
    expect(now?.position).toEqual({ slot: "1" });
  });

  it("makes no RPC call offline", async () => {
    const fetch = stubAccounts({});
    const { proof } = await checkKyiVerification(memoVerification(), solToken);
    expect(proof?.status).toBe("unverifiable");
    expect(proof?.reason).toBe("online checks not requested");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts a memo from the legacy program", async () => {
    const check = await checkMemo(
      memoTransaction({
        instructions: [memoInstruction(MEMO, LEGACY_MEMO_PROGRAM)],
      }),
    );
    expect(check.status).toBe("valid");
  });

  it("rejects a memo written by a program the transaction calls", async () => {
    const check = await checkMemo(
      memoTransaction({
        instructions: [],
        innerInstructions: [{ index: 0, instructions: [memoInstruction()] }],
      }),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("transaction carries the memo failed");
  });

  const checkMemoWithRpcError = (code: number) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { id } = JSON.parse(init.body as string);
        return Response.json({
          jsonrpc: "2.0",
          id,
          error: { code, message: "RPC error" },
        });
      }),
    );
    return checkKyiVerification(
      { ...memoVerification(), authority },
      solToken,
      { rpcUrls, at: ["now"] },
    );
  };

  it("cannot tell when the RPC keeps no transaction history", async () => {
    const { at } = await checkMemoWithRpcError(-32011);
    expect(at.now?.status).toBe("unverifiable");
    expect(at.now?.reason).toBe(`Solana RPC has no transaction ${TX}`);
  });

  it("throws on other RPC errors", async () => {
    await expect(checkMemoWithRpcError(-32019)).rejects.toThrow();
  });

  it("rejects a memo with extra text", async () => {
    const check = await checkMemo(
      memoTransaction({ instructions: [memoInstruction(`${MEMO}!`)] }),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("transaction carries the memo failed");
  });

  it("rejects the memo text from another program", async () => {
    const check = await checkMemo(
      memoTransaction({ instructions: [memoInstruction(MEMO, mint)] }),
    );
    expect(check.reason).toBe("transaction carries the memo failed");
  });

  it("rejects a transaction the wallet appears in but did not sign", async () => {
    const check = await checkMemo(memoTransaction({ signer: mintAuthority }));
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("transaction is signed by the sender failed");
  });

  it("rejects a sender other than the wallet", async () => {
    const check = await checkMemo(
      memoTransaction({ signer: mintAuthority }),
      memoVerification({ sender: mintAuthority }),
    );
    expect(check.status).toBe("invalid");
    expect(check.reason).toBe("claimed sender is the wallet failed");
  });

  it("rejects a failed transaction with a serializable report", async () => {
    const check = await checkMemo(
      memoTransaction({ err: { InstructionError: [0, { Custom: 1 }] } }),
    );
    expect(check.reason).toBe("transaction succeeded failed");
    expect(() => JSON.stringify(check)).not.toThrow();
  });

  it("cannot tell when the RPC has no such transaction", async () => {
    const check = await checkMemo(null);
    expect(check.status).toBe("unverifiable");
    expect(check.reason).toBe(`Solana RPC has no transaction ${TX}`);
  });

  it("cannot check a transfer with no recorded chain", async () => {
    const check = await checkMemo(
      memoTransaction(),
      memoVerification({ caip2: null }),
    );
    expect(check.status).toBe("unverifiable");
    expect(check.reason).toBe("proof material missing");
  });
});
