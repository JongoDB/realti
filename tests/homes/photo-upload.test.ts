import { describe, expect, it, vi } from "vitest";
import { uploadPhotos, type UploadDeps } from "../../app/s/[searchId]/homes/[homeId]/photo-upload";

const ids = { searchId: "s-1", homeId: "h-1" };

function photo(name: string, type = "image/jpeg", size = 1200) {
  return new File([new Uint8Array(size)], name, { type });
}

// The browser half of the upload (docs/specs/shared-search.md § Photos): token, Blob upload,
// then completePhotoAction. Every dependency is a fake, so nothing here touches the network.
function fakes(overrides: Partial<UploadDeps> = {}) {
  const calls: string[] = [];
  const deps: UploadDeps = {
    requestToken: vi.fn(async (input) => {
      calls.push(`token ${input.contentType} ${input.byteSize}`);
      return { ok: true as const, uploadId: "u-1", storageKey: `homes/${input.homeId}/u-1`, clientToken: "client-token" };
    }),
    putBlob: vi.fn(async (pathname, _file, options) => {
      calls.push(`put ${pathname} ${options.token} ${options.contentType}`);
    }),
    complete: vi.fn(async (_searchId, _homeId, storageKey) => {
      calls.push(`complete ${storageKey}`);
      return { ok: true as const, photoId: "p-1" };
    }),
    ...overrides,
  };
  return { deps, calls };
}

describe("docs/specs/ui-overhaul.md", () => {
  it("asks for a token, uploads to that key, then completes, one photo at a time", async () => {
    const { deps, calls } = fakes();
    expect(await uploadPhotos([photo("a.jpg"), photo("b.png", "image/png", 10)], ids, deps)).toEqual({
      added: 2,
      error: null,
    });
    expect(calls).toEqual([
      "token image/jpeg 1200",
      "put homes/h-1/u-1 client-token image/jpeg",
      "complete homes/h-1/u-1",
      "token image/png 10",
      "put homes/h-1/u-1 client-token image/png",
      "complete homes/h-1/u-1",
    ]);
  });

  it("refuses a type or size the server would refuse, before asking for a token", async () => {
    const { deps } = fakes();
    expect(await uploadPhotos([photo("a.gif", "image/gif")], ids, deps)).toEqual({ added: 0, error: "photo_type" });
    expect(await uploadPhotos([photo("big.jpg", "image/jpeg", 4_000_001)], ids, deps)).toEqual({
      added: 0,
      error: "photo_too_large",
    });
    expect(deps.requestToken).not.toHaveBeenCalled();
  });

  it("stops at the first failure and says how many made it", async () => {
    let round = 0;
    const { deps } = fakes({
      requestToken: vi.fn(async (input) => {
        round += 1;
        return round === 1
          ? { ok: true as const, uploadId: "u-1", storageKey: `homes/${input.homeId}/u-1`, clientToken: "t" }
          : { ok: false as const, code: "photo_cap" };
      }),
    });
    expect(await uploadPhotos([photo("a.jpg"), photo("b.jpg"), photo("c.jpg")], ids, deps)).toEqual({
      added: 1,
      error: "photo_cap",
    });
    expect(deps.complete).toHaveBeenCalledTimes(1);
  });

  it("reports a failed Blob upload or a refused completion without throwing", async () => {
    const failedPut = fakes({
      putBlob: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    expect(await uploadPhotos([photo("a.jpg")], ids, failedPut.deps)).toEqual({ added: 0, error: "upload_failed" });
    expect(failedPut.deps.complete).not.toHaveBeenCalled();

    const refused = fakes({ complete: vi.fn(async () => ({ ok: false as const, code: "photo_type" })) });
    expect(await uploadPhotos([photo("a.jpg")], ids, refused.deps)).toEqual({ added: 0, error: "photo_type" });

    // Without Blob storage set up, the token route issues no client token.
    const noBlob = fakes({
      requestToken: vi.fn(async () => ({ ok: true as const, uploadId: "u", storageKey: "homes/h-1/u" })),
    });
    expect(await uploadPhotos([photo("a.jpg")], ids, noBlob.deps)).toEqual({ added: 0, error: "upload_failed" });
  });
});
