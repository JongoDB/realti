import { describe, expect, it } from "vitest";
import {
  commandCodesCovered,
  errorCodes,
  errorMessage,
  fallbackErrorMessage,
  successCodes,
  type CodesCovered,
} from "../../lib/errors";
import { homeCap } from "../../lib/homes/commands";
import { maxPhotoBytes } from "../../lib/photos/complete";
import { dataRightsCopy } from "../../lib/copy/data-rights";

describe("docs/specs/ui-overhaul.md", () => {
  it("gives every command code a plain sentence instead of the code", () => {
    for (const code of errorCodes) {
      const message = errorMessage(code);
      expect(message, code).not.toBe(fallbackErrorMessage);
      if (code === "undone") {
        expect(message).toBe(dataRightsCopy.errors.undone);
        expect(message).not.toBe(code);
      } else expect(message, code).not.toContain(code);
      expect(message, code).not.toContain("_");
      expect(message.endsWith("."), code).toBe(true);
      expect(message, code).not.toMatch(/sorry|oops/i);
    }
  });

  it("falls back to a generic sentence for unknown or missing codes", () => {
    expect(errorMessage("not_a_real_code")).toBe(fallbackErrorMessage);
    expect(errorMessage("")).toBe(fallbackErrorMessage);
    expect(errorMessage(null)).toBe(fallbackErrorMessage);
    expect(errorMessage(undefined)).toBe(fallbackErrorMessage);
  });

  it("quotes the photo size and home caps that the commands enforce", () => {
    expect(errorMessage("photo_too_large")).toBe(`That photo is over ${maxPhotoBytes / 1_000_000} MB. Choose a smaller one.`);
    expect(errorMessage("home_cap")).toBe(
      `This search holds ${homeCap} homes, the most it can. Remove one to add another.`,
    );
    expect(errorMessage("photo_too_large")).toBe("That photo is over 4 MB. Choose a smaller one.");
    expect(errorMessage("home_cap")).toBe("This search holds 200 homes, the most it can. Remove one to add another.");
  });

  it("type-checks every code a command returns against the messages and success codes", () => {
    // The real check is `npm run typecheck`: lib/errors.ts stops compiling when a command
    // returns a code with no message that isn't a success code. These lines pin the helper.
    expect(commandCodesCovered).toBe(true);
    expect(successCodes).toEqual(["check_email", "already_member"]);
    const covered: CodesCovered<"validation" | "check_email"> = true;
    // @ts-expect-error a code with no message and no success meaning
    const uncovered: CodesCovered<"validation" | "made_up_code"> = true;
    expect([covered, uncovered]).toEqual([true, true]);
  });
});
