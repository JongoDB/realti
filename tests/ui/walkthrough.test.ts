import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import LoginPage from "../../app/login/page";
import { CheckEmail } from "../../app/login/sign-in-form";
import { formatPostalAddress } from "../../lib/address";

describe("docs/specs/buyer-brief.md", () => {
  it("keeps sign-in free of the static how-to", async () => {
    const signIn = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(signIn).toContain("Email me a sign-in link");
    expect(signIn).not.toContain("How to use Realti");

    // Check your email is the form's own state after it sends (docs/specs/ui-overhaul.md § Sign in).
    const sent = renderToStaticMarkup(createElement(CheckEmail, { email: "bea@example.com", callbackUrl: "/", onBack: () => {} }));
    expect(sent).toContain("Check your email");
    expect(sent).not.toContain("How to use Realti");
    expect(sent).not.toContain("Guide");
  });
});

describe("docs/specs/ui-facelift.md", () => {
  it("copies the street, city, state, and ZIP", () => {
    expect(
      formatPostalAddress({
        addressLine: "227 S Hague Ave",
        city: "Columbus",
        state: "OH",
        zip: "43204",
      }),
    ).toBe("227 S Hague Ave, Columbus, OH 43204");
    expect(formatPostalAddress({ addressLine: "215 Valley St", city: "Oakland" })).toBe("215 Valley St, Oakland");
    expect(formatPostalAddress({ city: "Columbus", state: "OH", zip: "43204" })).toBe("Columbus, OH 43204");
    expect(formatPostalAddress({})).toBe("");
  });
});
