import { cache } from "react";
import { getSession } from "./auth";
import { readBrief } from "./brief/commands";
import { getSearchName } from "./members";
import { listSearchSwitcher } from "./searches/switcher";
import { readRenderSearchPeople } from "./searches/people";

// React invalidates these at the request boundary. headers() is read inside getSession.
// Actions and route handlers keep their authoritative, uncached entry points.
export const getRenderSession = cache(getSession);
export const readRenderBrief = cache(readBrief);
export const getRenderSearchName = cache(getSearchName);
export const listRenderSearchSwitcher = cache(listSearchSwitcher);
export const listRenderMembers = cache(async (searchId: string) => (await readRenderSearchPeople(searchId))
  .filter(row => !row.removedAt)
  .map(({ userId, role, name, email }) => ({ userId, role, name, email })));
