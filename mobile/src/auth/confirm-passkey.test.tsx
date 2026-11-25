import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ConfirmPasskeySheet } from './confirm-passkey';
import { SignInFailure } from './session';

describe('docs/specs/native-apps.md', () => {
  it('retains the existing confirmation code when resend is capped (docs/specs/ci-hardening.md RLT-30)', async () => {
    const message = 'We couldn’t check the limit. Try again in a few minutes.';
    const send = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new SignInFailure(message));
    await render(<ConfirmPasskeySheet email="buyer@example.test" send={send} verify={jest.fn()} close={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    await fireEvent.changeText(screen.getByLabelText('Code'), '123');
    await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByLabelText('Code').props.value).toBe('123');
    expect(screen.getByRole('button', { name: 'Email me a code' }).props.accessibilityState?.disabled).toBeFalsy();
  });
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
