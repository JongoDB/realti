import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ConfirmPasskeySheet } from './confirm-passkey';
import { SignInFailure } from './session';

describe('docs/specs/native-apps.md', () => {
  it('emails a code to the account address and submits the sixth digit without allowing another email', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const verify = jest.fn().mockRejectedValue(new SignInFailure("That code isn't right. Check the email and try again."));
    const close = jest.fn();
    await render(<ConfirmPasskeySheet email="buyer@example.test" send={send} verify={verify} close={close} />);
    expect(screen.getByRole('header', { name: "Confirm it's you" })).toBeTruthy();
    expect(screen.getByText("We'll email you a code first.")).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    expect(send).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(screen.getByLabelText('Code'), '123456');
    await waitFor(() => expect(verify).toHaveBeenCalledWith('123456'));
    expect(await screen.findByText("That code isn't right. Check the email and try again.")).toBeTruthy();
    expect(screen.getByLabelText('Code').props.textContentType).toBe('oneTimeCode');
    expect(screen.queryByText('Use a different email')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
