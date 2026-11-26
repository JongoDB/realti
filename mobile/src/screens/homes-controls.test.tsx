import { fireEvent, render, screen } from '@testing-library/react-native';
import { HomesControls } from './homes-controls';
import { homesFixture } from './homes-list.fixture';

describe('docs/specs/native-apps.md · native homes sort and filters', () => {
  it('opens every shared sort option, marks the server selection and changes only sort', async () => {
    const data = homesFixture();
    data.state.sort = 'price-asc';
    const change = jest.fn();
    await render(<HomesControls data={data} change={change} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sort, Price low to high' }));
    expect(screen.getByRole('header', { name: 'Sort homes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Price low to high', selected: true })).toBeTruthy();
    for (const name of ['Best fit first', 'Newest', 'Price low to high', 'Price high to low']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Newest' }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith({ sort: 'new' });
    expect(screen.queryByRole('header', { name: 'Sort homes' })).toBeNull();
  });

  it('keeps every filter and grouping edit in a draft until Apply filters', async () => {
    const data = homesFixture();
    data.savers.push({ userId: 'former-saver', name: 'Rae', formerMember: true });
    const change = jest.fn();
    await render(<HomesControls data={data} change={change} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Beds, 3+' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Baths, 1.5+' }));
    await fireEvent.changeText(screen.getByLabelText('Price at most'), '600,000');
    await fireEvent.press(screen.getByRole('button', { name: 'Your vote, Yes' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Listing status, Pending' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Home type, Condo' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Listing site, Redfin' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Added by, Rae, former member' }));
    await fireEvent.changeText(screen.getByLabelText('From'), '2026-11-01');
    await fireEvent.changeText(screen.getByLabelText('Through'), '2026-11-25');
    await fireEvent.press(screen.getByRole('button', { name: 'Group by, City' }));
    expect(change).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith({
      minBeds: '3', minBaths: '1.5', maxPrice: '600,000', myVote: 'yes', status: 'pending',
      propertyType: 'condo', site: 'redfin', addedBy: 'former-saver', addedFrom: '2026-11-01', addedThrough: '2026-11-25', group: 'city',
    });
    expect(screen.queryByRole('header', { name: 'Filters' })).toBeNull();
  });

  it('shows all web status, type, site and grouping choices with unambiguous labels', async () => {
    await render(<HomesControls data={homesFixture()} change={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    const groups: Record<string, string[]> = {
      'Listing status': ['Any', 'For sale', 'Pending', 'Contingent', 'Sold', 'Off market', 'Not sure', 'Not entered'],
      'Home type': ['Any', 'Single family', 'Condo', 'Townhouse', 'Multi-family', 'Manufactured', 'Land', 'Other', 'Not entered'],
      'Listing site': ['Any', 'Zillow', 'Redfin', 'Realtor.com', 'Other sites'],
      'Your vote': ['Any', 'Yes', 'Maybe', 'No', 'Not voted'],
      'Group by': ['None', 'City', 'Status', 'Home type', 'Listing site', 'Added by'],
    };
    for (const [group, values] of Object.entries(groups)) for (const value of values) {
      expect(screen.getByRole('button', { name: `${group}, ${value}` })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Added by, Anyone', selected: true })).toBeTruthy();
    expect(screen.getByLabelText('From').props.accessibilityHint).toBe('YYYY-MM-DD');
    expect(screen.getByLabelText('Through').props.accessibilityHint).toBe('YYYY-MM-DD');
  });

  it('initializes selected controls from server state and excludes grouping from the active count', async () => {
    const data = homesFixture();
    data.state.group = 'city';
    data.state.filters = { ...data.state.filters, minBeds: '2', site: 'zillow' };
    await render(<HomesControls data={data} change={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters, 2 active' }));
    expect(screen.getByRole('button', { name: 'Beds, 2+', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Listing site, Zillow', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Group by, City', selected: true })).toBeTruthy();
  });

  it('discards cancelled drafts and reads fresh server values when reopened', async () => {
    const data = homesFixture();
    data.state.filters.maxPrice = '400000';
    const change = jest.fn();
    const view = await render(<HomesControls data={data} change={change} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters, 1 active' }));
    await fireEvent.changeText(screen.getByLabelText('Price at most'), '500000');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(change).not.toHaveBeenCalled();
    const next = homesFixture();
    next.state.filters.maxPrice = '450000';
    await view.rerender(<HomesControls data={next} change={change} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters, 1 active' }));
    expect(screen.getByLabelText('Price at most').props.value).toBe('450000');
    expect(change).not.toHaveBeenCalled();
  });

  it('clears the entire draft without navigating until Apply filters', async () => {
    const data = homesFixture();
    data.state.filters = { myVote: 'yes', status: 'sold', propertyType: 'land', site: 'other', addedBy: 'viewer', minBeds: '4', minBaths: '3', maxPrice: '700000', addedFrom: '2026-10-01', addedThrough: '2026-11-01' };
    data.state.group = 'site';
    const change = jest.fn();
    await render(<HomesControls data={data} change={change} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters, 10 active' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Price at most').props.value).toBe('');
    expect(screen.getByRole('button', { name: 'Group by, None', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Apply filters' }));
    expect(change).toHaveBeenCalledWith({ myVote: 'any', status: 'any', propertyType: 'any', site: 'any', addedBy: 'any', minBeds: '', minBaths: '', maxPrice: '', addedFrom: '', addedThrough: '', group: '' });
  });

  it('does not render the lead-owned search, pile or selection controls', async () => {
    await render(<HomesControls data={homesFixture()} change={jest.fn()} />);
    expect(screen.getAllByRole('button').map(button => button.props.accessibilityLabel)).toEqual(['Sort, Best fit first', 'Filters']);
    expect(screen.queryByLabelText('Search homes')).toBeNull();
  });
});
