import type { HomesListData } from '../../../lib/api/v1/homes';

export const searchId = '12345678-1234-4234-8234-123456789abc';
export const homeId = '22345678-1234-4234-8234-123456789abc';
export const root = `/s/${searchId}`;
export function homesFixture(role: 'buyer' | 'partner' | 'family' | 'realtor' = 'buyer'): HomesListData {
  const manage = role === 'buyer' || role === 'partner';
  return {
    searchId, searchName: 'Our next home', allSearches: true, viewer: { userId: 'viewer', name: 'Alex', role },
    state: { q: '', view: 'all', sort: 'fit', group: '', filters: { myVote: '', status: '', propertyType: '', site: '', addedBy: '', minBeds: '', minBaths: '', maxPrice: '', addedFrom: '', addedThrough: '' } },
    homes: [{
      id: homeId, addressLine: '123 Pine St', city: 'Philadelphia', state: 'PA', zip: '19103', formattedAddress: '123 Pine St, Philadelphia, PA 19103',
      priceCents: 42500000, beds: 3, baths: 2, sqft: 1800, lotSqft: null, status: 'active', propertyType: 'townhouse',
      source: 'zillow', canonicalUrl: 'https://www.zillow.com/homedetails/123', displayHost: 'Zillow',
      imageUrl: null, listingPhotoUrls: [], listingPhotoCount: 0, missingListingPhotos: false, uploadedPhotos: [], uploadedPhotoCount: 0, coverPhotoUrl: null,
      matchOverall: 'pass', firstFailLabel: null, pile: 'worth', fitLabel: '3 of 3 fit', bonusLabel: null, briefFailLabel: null, briefFailLabels: [],
      tally: { yes: 0, maybe: 0, no: 0, unvoted: 1 }, myVote: null, voters: [{ userId: 'viewer', name: 'Alex', role, vote: '' }],
      fit: { pass: 3, fail: 0, unknown: 0, total: 3 }, missLabel: null, commentCount: 0, waitingOnRealtor: false, canRemove: true,
      addedByUserId: 'viewer', addedByName: 'Alex', formerMember: false, createdAt: '2026-11-25T12:00:00.000Z',
      actions: [{ key: 'open', href: `${root}/homes/${homeId}` }, { key: 'open-new-tab', href: `${root}/homes/${homeId}` }, ...(role !== 'family' ? [{ key: 'plan' as const, href: `${root}/plan?homeId=${homeId}` }] : []), { key: 'listing', href: 'https://www.zillow.com/homedetails/123' }, { key: 'copy-address' }, ...(manage ? [{ key: 'edit' as const, href: `${root}/homes/${homeId}/edit` }, { key: 'select' as const }, { key: 'remove' as const }] : [])],
    }],
    groups: [], savers: [{ userId: 'viewer', name: 'Alex', formerMember: false }],
    counts: { all: 1, turn: 1, worth: 1, check: 0, ruled: 0 }, briefActive: true, briefSaved: true, briefChips: ['3+ beds'], buyerName: 'Alex',
    householdRail: { homeCount: 1, members: [{ userId: 'viewer', name: 'Alex', role, toVote: 1 }] },
  };
}
