import { fallbackErrorMessage } from '../../../lib/errors';
import { incomingPath } from '../shell/incoming-url';
import { safeCallbackPath } from '../shell/paths';
import { ShellFailure, type ShellErrorKind } from '../shell/errors';
import { playHaptic } from '../shell/haptics';

export type HandoffSource = { uri: string; headers: Record<string, string> };
export type PageNavigation = { url: string };
export interface AuthGateway {
  initialize(): Promise<void>;
  hasSession(): Promise<boolean>;
  handoff(to: string): Promise<HandoffSource>;
  clear(): Promise<void>;
  verifyLink(token: string): Promise<void>;
}
export class SignInFailure extends Error {}
export class SessionExpired extends SignInFailure {
  constructor() { super(fallbackErrorMessage); }
}
type Snapshot = {
  status: 'loading' | 'signed-out' | 'signed-in';
  source: HandoffSource | null;
  sourceGeneration?: number;
  error: string | null;
  shellError?: ShellErrorKind;
  navigation?: PageNavigation;
};

export class SessionController {
  private state: Snapshot = { status: 'loading', source: null, error: null };
  private listeners = new Set<() => void>();
  private initialization?: Promise<void>;
  private authentication?: Promise<void>;
  private generation = 0;
  private target = '/';
  private lastHandoff: number | null = null;
  private awaitingSignInCommit = false;
  private started = false;

  constructor(private auth: AuthGateway, private origin: string) {}
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private update(state: Snapshot) {
    this.state = state;
    this.listeners.forEach(listener => listener());
  }
  private ready() {
    return this.initialization ??= this.auth.initialize().catch(error => {
      this.initialization = undefined;
      throw error;
    });
  }
  async whenReady<T>(operation: () => Promise<T>): Promise<T> {
    await this.ready();
    return operation();
  }
  start = (url?: string) => {
    if (this.started) return Promise.resolve();
    this.started = true;
    return this.enter(url ? incomingPath(url, this.origin) : '/');
  };
  incoming = (url: string): Promise<void> => {
    if (this.authentication) return this.authentication.then(() => this.incoming(url));
    this.started = true;
    const path = incomingPath(url, this.origin);
    if (this.state.status === 'signed-in') {
      if (new URL(path, this.origin).pathname === '/app/sign-in') return this.enter(path, false, true);
      ++this.generation;
      this.target = path;
      this.update({ status: 'signed-in', source: this.state.source, sourceGeneration: this.state.sourceGeneration, navigation: { url: new URL(this.target, this.origin).href }, error: null });
      return Promise.resolve();
    }
    return this.enter(path);
  };
  login = (to: string) => this.authentication ?? this.enter(safeCallbackPath(to, this.origin), true);
  retry = () => this.authentication ?? this.enter(this.target);
  signInAgain = async () => {
    ++this.generation;
    this.awaitingSignInCommit = false;
    try { await this.auth.clear(); }
    finally {
      this.lastHandoff = null;
      this.update({ status: 'signed-out', source: null, error: null });
    }
  };
  pageCommitted = (source: HandoffSource) => {
    if (!this.awaitingSignInCommit || this.state.status !== 'signed-in' || this.state.source !== source) return;
    this.awaitingSignInCommit = false;
    void playHaptic('success');
  };

  private async enter(path: string, fromLogin = false, reuseWebSession = false) {
    const generation = ++this.generation;
    const previousSource = this.state.source;
    if (!reuseWebSession) this.update({ status: 'loading', source: null, error: null });
    const url = new URL(path, this.origin);
    const link = url.pathname === '/app/sign-in';
    this.target = link ? '/' : path;
    try {
      await this.ready();
      if (generation !== this.generation) return;
      const signedIn = await this.auth.hasSession();
      if (generation !== this.generation) return;
      if (signedIn && reuseWebSession && previousSource) {
        this.update({ status: 'signed-in', source: previousSource, sourceGeneration: this.state.sourceGeneration, navigation: { url: new URL(this.target, this.origin).href }, error: null });
        return;
      }
      if (fromLogin && signedIn && this.lastHandoff !== null && Date.now() - this.lastHandoff < 10_000) {
        this.awaitingSignInCommit = false;
        await this.auth.clear();
        throw new ShellFailure('signIn');
      }
      if (!signedIn) {
        this.awaitingSignInCommit = false;
        if (reuseWebSession) this.update({ status: 'loading', source: null, error: null });
        await this.auth.clear();
        if (generation !== this.generation) return;
        const token = link ? url.searchParams.get('token') : null;
        if (!token) {
          this.update({ status: 'signed-out', source: null, error: null });
          return;
        }
        await this.auth.verifyLink(token);
        this.awaitingSignInCommit = true;
      }
      await this.finish(generation);
    } catch (error) { this.failed(error, generation); }
  }
  authenticated = (purpose: 'sign-in' | 'confirmation' = 'sign-in'): Promise<void> => {
    if (this.authentication) return this.authentication;
    this.awaitingSignInCommit = purpose === 'sign-in';
    const generation = ++this.generation;
    if (this.state.status !== 'signed-in') this.update({ status: 'loading', source: null, error: null });
    // Reconnects and old-web-view auth callbacks reuse this handoff rather than
    // superseding the credential change in a passkey confirmation.
    const pending: Promise<void> = this.finish(generation).catch(error => this.failed(error, generation)).finally(() => {
      if (this.authentication === pending) this.authentication = undefined;
    });
    this.authentication = pending;
    return pending;
  };
  private async finish(generation: number) {
    await this.ready();
    if (generation !== this.generation) return;
    const source = await this.auth.handoff(this.target);
    if (generation !== this.generation) return;
    this.lastHandoff = Date.now();
    this.update({ status: 'signed-in', source, sourceGeneration: generation, error: null });
  }
  private failed(error: unknown, generation: number) {
    if (generation !== this.generation) return;
    this.update({ status: 'signed-out', source: null, error: error instanceof SignInFailure ? error.message : fallbackErrorMessage,
      ...(error instanceof ShellFailure ? { shellError: error.kind } : {}) });
  }
  recordPage(path: string) { this.target = safeCallbackPath(path, this.origin); }
  unauthorized = async () => {
    if (this.authentication) return this.authentication;
    const generation = ++this.generation;
    try {
      if (await this.auth.hasSession()) {
        await this.finish(generation);
      } else {
        this.awaitingSignInCommit = false;
        await this.auth.clear();
        if (generation === this.generation) this.update({ status: 'signed-out', source: null, error: null });
      }
    } catch (error) { this.failed(error, generation); }
  };
}
