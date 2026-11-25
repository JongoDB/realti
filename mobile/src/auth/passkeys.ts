import type { NativeAuth, RegistrationIdentity } from './client';
import type { SessionController } from './session';
import { fallbackErrorMessage } from '../../../lib/errors';

export class ConfirmationRequired extends Error {}
type Gateway = Pick<NativeAuth, 'registerPasskey' | 'registrationIdentity' | 'verifyCode' | 'revokePreviousSession'>;
export async function beginRegistration(auth: Gateway): Promise<
  { kind: 'added' | 'cancelled' } | { kind: 'confirm'; identity: RegistrationIdentity }
> {
  try { return { kind: await auth.registerPasskey() ? 'added' : 'cancelled' }; }
  catch (error) {
    if (!(error instanceof ConfirmationRequired)) throw error;
    return { kind: 'confirm', identity: await auth.registrationIdentity() };
  }
}
export async function confirmRegistration(auth: Gateway, session: Pick<SessionController, 'authenticated' | 'signInAgain'> & { snapshot(): { status: string } }, identity: RegistrationIdentity, code: string) {
  await auth.verifyCode(identity.email, code);
  try {
    await auth.revokePreviousSession(identity.token);
    await session.authenticated('confirmation');
    if (session.snapshot().status !== 'signed-in') throw new Error(fallbackErrorMessage);
  } catch (error) {
    // OTP has replaced the native cookie. Discard both clients on a failed
    // reconciliation so cancelling the sheet cannot resume the old web session.
    await session.signInAgain();
    throw error;
  }
  return auth.registerPasskey();
}
