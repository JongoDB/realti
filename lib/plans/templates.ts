// Reviewed national explanations: docs/specs/plan.md. No runtime source fetch.
export const nationalTemplates = [
  {
    id: "buyer_agreement", version: "1", order: 1, ownerRole: "buyer", domain: "general",
    title: "Review the buyer agreement and agent pay",
    reason: "Review the agent’s services, duration and pay. These are negotiable; compensation is not set by law. Ask an agent about services and pay, or an attorney about terms you do not understand.",
    url: "https://www.nar.realtor/the-facts/consumer-guide-to-written-buyer-agreements",
    quote: "Compensation between you and your real estate professional is negotiable and not set by law.",
  },
  {
    id: "preapproval", version: "1", order: 2, ownerRole: "lender", domain: "financing",
    title: "Get pre-approved if you plan to borrow",
    reason: "Discuss financing with your lender. Keep underwriting paperwork in the lender portal.",
    url: "https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/",
    quote: "Get at least three preapprovals",
  },
  {
    id: "cash_to_close", version: "1", order: 3, ownerRole: "buyer", domain: "general",
    title: "Understand cash to close",
    reason: "Discuss down payment, costs and agreed credits with your lender and title company. Estimate: Not on file · Ask your lender or title company",
    url: "https://www.consumerfinance.gov/owning-a-home/loan-estimate/",
    quote: "Your Estimated Cash to Close is the estimated amount of money you will have to bring to closing.",
  },
  {
    id: "assistance", version: "1", order: 4, ownerRole: "buyer", domain: "general",
    title: "Ask about homebuyer assistance",
    reason: "Ask your lender about homebuyer assistance. Programs: Not on file · Ask your lender",
    url: "https://www.consumerfinance.gov/consumer-tools/mortgages/shopping-for-a-mortgage/",
    quote: "Ask about loans available through your state’s housing finance agency.",
  },
  {
    id: "title_contact", version: "1", order: 5, ownerRole: "buyer", domain: "general",
    title: "Verify your title or closing contact early",
    reason: "Establish a trusted contact and phone number independently before instructions arrive. This checklist acknowledgment does not verify a contact or payment instructions.",
    url: "https://www.consumerfinance.gov/archive/blog/mortgage-closing-scams-how-protect-yourself-and-your-closing-funds/",
    quote: "Write down their names and contact information.",
  },
] as const;
export const templateVerifiedOn = "2026-11-12";
export const homesteadPreview = {
  title: "Check homestead filing after closing", phase: "post_close" as const,
  reason: "Filing rule and date: Not on file · Ask your tax collector or title company",
};
