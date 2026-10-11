import { describe, expect, it } from "vitest";
import { htmlForText } from "../../lib/email/html-part";

describe("docs/specs/shared-search.md", () => {
  it("keeps the invite facts in the html part and escapes markup", () => {
    const acceptUrl = "https://realti.jondevs.com/invite/abc";
    const html = htmlForText(
      [
        "You're invited to Oak Street as a Partner.",
        "",
        `Accept: ${acceptUrl}`,
        "",
        "This invitation expires in 14 days.",
        "",
      ].join("\n"),
    );
    expect(html).toContain("Oak Street");
    expect(html).toContain("Partner");
    expect(html).toContain("14 days");
    expect(html).toContain(`href="${acceptUrl}"`);
    expect(html).not.toContain("Beds");
    expect(htmlForText("Hello <script>")).toContain("&lt;script&gt;");
    expect(htmlForText("Hello <script>")).not.toContain("<script>");
  });
});
