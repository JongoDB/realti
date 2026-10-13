// The browser half of Add photos (docs/specs/shared-search.md § Photos): ask the token route for
// an upload key, put the bytes straight into Blob storage with the client token issued for that
// key, then completePhotoAction, which checks, re-encodes, and keeps the photo. The bytes never
// pass through a Server Action body.

import { maxPhotoBytes } from "@/lib/limits";
import { completePhotoAction } from "../actions";

const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

type TokenResponse =
  | { ok: true; uploadId: string; storageKey: string; clientToken?: string }
  | { ok: false; code: string };

export type UploadDeps = {
  requestToken: (input: { searchId: string; homeId: string; contentType: string; byteSize: number }) => Promise<TokenResponse>;
  putBlob: (pathname: string, file: File, options: { token: string; contentType: string }) => Promise<unknown>;
  complete: (
    searchId: string,
    homeId: string,
    storageKey: string,
  ) => Promise<{ ok: true; photoId: string } | { ok: false; code: string }>;
};

async function requestToken(input: Parameters<UploadDeps["requestToken"]>[0]): Promise<TokenResponse> {
  const response = await fetch("/api/photos/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  try {
    return (await response.json()) as TokenResponse;
  } catch {
    return { ok: false, code: "upload_failed" };
  }
}

async function putBlob(pathname: string, file: File, options: { token: string; contentType: string }) {
  const { put } = await import("@vercel/blob/client");
  return put(pathname, file, { access: "private", token: options.token, contentType: options.contentType });
}

const browserDeps: UploadDeps = { requestToken, putBlob, complete: completePhotoAction };

async function uploadOne(file: File, ids: { searchId: string; homeId: string }, deps: UploadDeps) {
  if (!allowedTypes.has(file.type)) return { ok: false as const, code: "photo_type" };
  if (file.size > maxPhotoBytes) return { ok: false as const, code: "photo_too_large" };
  let token: TokenResponse;
  try {
    token = await deps.requestToken({ ...ids, contentType: file.type, byteSize: file.size });
  } catch {
    return { ok: false as const, code: "upload_failed" };
  }
  if (!token.ok) return token;
  // No client token means Blob storage isn't set up where this runs.
  if (!token.clientToken) return { ok: false as const, code: "upload_failed" };
  try {
    await deps.putBlob(token.storageKey, file, { token: token.clientToken, contentType: file.type });
  } catch {
    return { ok: false as const, code: "upload_failed" };
  }
  return deps.complete(ids.searchId, ids.homeId, token.storageKey);
}

// Uploads in order and stops at the first failure: the error is that photo's code, for
// errorMessage(), and added counts the photos kept before it.
export async function uploadPhotos(
  files: readonly File[],
  ids: { searchId: string; homeId: string },
  deps: UploadDeps = browserDeps,
): Promise<{ added: number; error: string | null }> {
  let added = 0;
  for (const file of files) {
    const result = await uploadOne(file, ids, deps);
    if (!result.ok) return { added, error: result.code };
    added += 1;
  }
  return { added, error: null };
}
