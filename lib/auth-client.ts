import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";

// The only browser auth client, for client components only (docs/specs/sign-in-and-account.md
// § Auth configuration). It runs the WebAuthn ceremonies, which need the browser: signing in with
// a passkey and adding one. Everything else goes through server actions over getAuth().api. In the
// browser it talks to /api/auth on the page's own origin.
export const authClient = createAuthClient({ plugins: [passkeyClient()] });
