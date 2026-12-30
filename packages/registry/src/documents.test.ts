import { describe, expect, it, vi } from "vitest";
import { fetchDocument } from "./documents.js";

const CID = `b${"a".repeat(58)}`;

const respond = (body: unknown, status = 200) =>
  vi.fn(async (_url: unknown) => Response.json(body, { status }));

describe("fetchDocument", () => {
  it("fetches a document by CID", async () => {
    const fetch = respond({ a: 1 });

    expect(await fetchDocument(CID, { fetch })).toEqual({ a: 1 });
    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://registry.bluprynt.com/documents/${CID}`,
    );
  });

  it("accepts a CIDv0", async () => {
    const cid = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
    const fetch = respond({});

    await fetchDocument(cid, { fetch });

    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://registry.bluprynt.com/documents/${cid}`,
    );
  });

  it("accepts an ipfs:// URI and another host", async () => {
    const fetch = respond({});

    await fetchDocument(`ipfs://${CID}`, {
      fetch,
      baseUrl: "https://registry-sandbox.bluprynt.com",
    });

    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://registry-sandbox.bluprynt.com/documents/${CID}`,
    );
  });

  it("accepts a baseUrl with a trailing slash", async () => {
    const fetch = respond({});

    await fetchDocument(CID, {
      fetch,
      baseUrl: "https://registry.bluprynt.com/",
    });

    expect(fetch.mock.calls[0]?.[0]).toBe(
      `https://registry.bluprynt.com/documents/${CID}`,
    );
  });

  it("gives undefined for an unknown CID", async () => {
    expect(
      await fetchDocument(CID, { fetch: respond({}, 404) }),
    ).toBeUndefined();
  });

  it("throws on any other failure", async () => {
    await expect(
      fetchDocument(CID, { fetch: respond({}, 500) }),
    ).rejects.toThrow("responded 500");
  });

  it.each(["", "../status/revocation-1", `${CID}?x=1`, "ipfs://nope"])(
    "rejects %j without a request",
    async (cid) => {
      const fetch = respond({});

      await expect(fetchDocument(cid, { fetch })).rejects.toThrow("Not a CID");
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
