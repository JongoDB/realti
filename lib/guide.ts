import type { Role } from "@/lib/authz";

export type GuideStep = {
  title: string;
  body: string;
  path: "" | "criteria" | "members" | "offers";
  target: "add-home" | "home" | "brief" | "members" | "offers";
};

const photos =
  "View on Zillow, View on Redfin, or View on Realtor.com for that site's photos. Upload only photos you took or have rights to use.";

const addHome: GuideStep = {
  title: "Add a home",
  body: `Press Add home. Paste a Zillow, Redfin, or Realtor.com link, press Read this listing, check the facts, then press Add home. ${photos}`,
  path: "",
  target: "add-home",
};

const card: GuideStep = {
  title: "Use the card",
  body: `Hold a card, or right-click it. Open home stays in Realti. Copy address copies the street, city, state, and ZIP. ${photos}`,
  path: "",
  target: "home",
};

const votes: GuideStep = {
  title: "Vote on a home",
  body: "On a home, vote Yes, Maybe, or No. A household note stays hidden from the realtor and from family and friends. A comment is visible to everyone in the search.",
  path: "",
  target: "home",
};

export function guidePath(searchId: string, step: GuideStep) {
  return step.path ? `/s/${searchId}/${step.path}` : `/s/${searchId}`;
}

export function guideSteps(role: Role): GuideStep[] {
  if (role === "family") {
    return [
      addHome,
      {
        title: "Read a home",
        body: `Homes in this search are listed here. ${card.body}`,
        path: "",
        target: "home",
      },
      {
        title: "Read the brief",
        body: "These rules score every home. You can read every rule. The buyer saves the brief. A miss shows in red.",
        path: "criteria",
        target: "brief",
      },
      {
        title: "Vote and comment",
        body: "Vote Yes, Maybe, or No. A comment is visible to everyone in the search. Household notes and offer requests stay with the buyer, a partner, and the realtor. A sign-in link expires in 15 minutes.",
        path: "",
        target: "home",
      },
    ];
  }
  if (role === "realtor") {
    return [
      addHome,
      {
        title: "Read a home",
        body: `Homes in this search are listed here. ${card.body}`,
        path: "",
        target: "home",
      },
      {
        title: "Read the brief",
        body: "These rules score every home. You can read every rule. The buyer saves the brief. A miss shows in red.",
        path: "criteria",
        target: "brief",
      },
      {
        title: "Vote and comment",
        body: "Vote Yes, Maybe, or No. A comment is visible to everyone in the search. Household notes stay with the buyer and a partner.",
        path: "",
        target: "home",
      },
      {
        title: "Acknowledge a request",
        body: "A sent request shows here. Press Acknowledge. Acknowledging does not send an offer to the listing agent. You do not start the draft. A sign-in link expires in 15 minutes.",
        path: "offers",
        target: "offers",
      },
    ];
  }
  const brief: GuideStep = {
    title: "Read the brief",
    body:
      role === "buyer"
        ? "These rules score every home. A miss shows in red. Press Save brief after you change the rules. You own one search."
        : "These rules score every home. A miss shows in red. You can read every rule. The buyer presses Save brief.",
    path: "criteria",
    target: "brief",
  };
  const offers: GuideStep = {
    title: "Ask for an offer",
    body:
      role === "buyer"
        ? "From a home, press Save offer, then Send to realtor. Sent requests show up here. That request is not an offer, and it is not sent to the listing agent."
        : "Sent requests show up here. You can read a request, including a draft. The buyer presses Save offer, then Send to realtor. That request is not an offer, and it is not sent to the listing agent.",
    path: "offers",
    target: "offers",
  };
  const householdVotes: GuideStep = {
    ...votes,
    body: `${votes.body} Remove home is the red button at the bottom of a home, and in the menu when you hold a card or right-click it. A home with a sent request stays.`,
  };
  if (role === "partner") return [addHome, card, brief, householdVotes, offers];
  return [
    addHome,
    card,
    brief,
    {
      title: "Invite the household",
      body: "Invite a partner, a Family/friend, or a realtor by email. They accept from that message. A sign-in link expires in 15 minutes.",
      path: "members",
      target: "members",
    },
    householdVotes,
    offers,
  ];
}
