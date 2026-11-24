import { fireEvent, render, screen } from '@testing-library/react-native';
import { ErrorView } from './errors';

describe('docs/specs/native-apps.md', () => {
  it.each([
    ['serverUpdate', 'This app needs an update on the Realti server', 'Try again later.', 'Try again'],
    ['appUpdate', 'Update Realti', 'This version of the app no longer works. Install the latest build from TestFlight.', 'Open TestFlight'],
    ['signIn', "Couldn't sign you in", 'Sign in again to keep going.', 'Sign in again'],
  ] as const)('shows the title, body and button for %s', async (kind, title, body, button) => {
    const action = jest.fn();
    await render(<ErrorView kind={kind} action={action} />);
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: button }));
    expect(action).toHaveBeenCalledTimes(1);
  });
});
