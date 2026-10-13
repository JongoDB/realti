import { describe, expect, it, vi } from "vitest";

// The messages quote the caps from lib/limits.ts, so changing a cap changes its message.
vi.mock("../../lib/limits", () => ({ maxPhotoBytes: 5_000_000, homeCap: 150 }));

describe("docs/specs/ui-overhaul.md", () => {
  it("follows the photo size and home caps when they change", async () => {
    const { errorMessage } = await import("../../lib/errors");
    expect(errorMessage("photo_too_large")).toBe("That photo is over 5 MB. Choose a smaller one.");
    expect(errorMessage("home_cap")).toBe("This search holds 150 homes, the most it can. Remove one to add another.");
  });
});
