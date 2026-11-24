import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { CheckEmailScreen, SignInScreen } from './screens';
import { SignInFailure } from './session';

describe('docs/specs/native-apps.md', () => {
  it('clears an initial link error on input', async () => {
    await render(<SignInScreen initialError="That link expired. Send a new one." requestEmail={jest.fn()} onSent={jest.fn()} passkeySupported={false} signInWithPasskey={jest.fn()} />);
    expect(screen.getByText('That link expired. Send a new one.')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Email'), 'buyer@example.test');
    expect(screen.queryByText('That link expired. Send a new one.')).toBeNull();
  });

  it('clears an initial error on a cancelled passkey attempt', async () => {
    await render(<SignInScreen initialError="Something went wrong. Try again." requestEmail={jest.fn()} onSent={jest.fn()} passkeySupported signInWithPasskey={jest.fn().mockResolvedValue(undefined)} />);
    await fireEvent.press(screen.getByText('Sign in with a passkey'));
    expect(screen.queryByText('Something went wrong. Try again.')).toBeNull();
  });
  it('emails a sign-in link and shows passkey sign-in only when supported', async () => {
    const email = jest.fn().mockResolvedValue(undefined);
    const sent = jest.fn();
    await render(<SignInScreen requestEmail={email} onSent={sent} passkeySupported={false} signInWithPasskey={jest.fn()} />);
    expect(screen.queryByText('Sign in with a passkey')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Email'), 'buyer@example.test');
    await fireEvent.press(screen.getByText('Email me a sign-in link'));
    await waitFor(() => expect(sent).toHaveBeenCalledWith('buyer@example.test'));
    expect(email).toHaveBeenCalledWith('buyer@example.test');
  });

  it('submits on the sixth digit, keeps a rejected code and prevents duplicate submits', async () => {
    const verify = jest.fn().mockRejectedValue(new SignInFailure("That code isn't right. Check the email and try again."));
    await render(<CheckEmailScreen email="buyer@example.test" verifyCode={verify} resend={jest.fn()} differentEmail={jest.fn()} />);
    await fireEvent.changeText(screen.getByLabelText('Code'), '123 456');
    await waitFor(() => expect(verify).toHaveBeenCalledWith('123456'));
    expect(screen.getByLabelText('Code').props.value).toBe('123456');
    expect(await screen.findByText("That code isn't right. Check the email and try again.")).toBeTruthy();
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('resends to the same email, clears the code, and exposes use a different email', async () => {
    const resend = jest.fn().mockResolvedValue(undefined);
    const different = jest.fn();
    await render(<CheckEmailScreen email="buyer@example.test" verifyCode={jest.fn()} resend={resend} differentEmail={different} />);
    await fireEvent.changeText(screen.getByLabelText('Code'), '123');
    await fireEvent.press(screen.getByText('Send a new email'));
    expect(await screen.findByText('Sent a new email')).toBeTruthy();
    expect(screen.getByLabelText('Code').props.value).toBe('');
    await fireEvent.press(screen.getByText('Use a different email'));
    expect(different).toHaveBeenCalled();
  });
});
