import type { z } from 'zod';
import type { apiFailureSchema } from '../../../lib/api/v1/common';
import {
  homesListResponseSchema, removeHomeResponseSchema, removeHomesRequestSchema,
  removeHomesResponseSchema, voteRequestSchema, voteResponseSchema, type HomesListData,
} from '../../../lib/api/v1/homes';
import { errorMessage, fallbackErrorMessage } from '../../../lib/errors';

export type HomesClientOptions = {
  origin: string;
  headers: Record<string, string>;
  getCookie(): Promise<string>;
};

export class HomesFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAt = 0,
    readonly uncertain = false,
  ) {
    super(code === 'server_error' ? fallbackErrorMessage : errorMessage(code, Math.max(0, retryAt - Date.now()) / 1000));
    this.name = 'HomesFailure';
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const listPath = /^\/s\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?(\?[^#]*)?$/i;
type FailureEnvelope = z.infer<typeof apiFailureSchema>;

function validId(value: string): string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new HomesFailure(400, 'validation');
  return value.toLowerCase();
}

function retryDeadline(header: string | null): number {
  if (!header?.trim()) return 0;
  const value = header.trim();
  const now = Date.now();
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const seconds = Number(value);
    const deadline = now + Math.ceil(seconds * 1000);
    return seconds > 0 && Number.isSafeInteger(deadline) ? deadline : 0;
  }
  const deadline = Date.parse(value);
  return Number.isFinite(deadline) && deadline > now ? deadline : 0;
}

export function createHomesClient(options: HomesClientOptions) {
  let configured: URL;
  try { configured = new URL(options.origin); }
  catch { throw new HomesFailure(400, 'validation'); }
  if (!['https:', 'http:'].includes(configured.protocol) || configured.username || configured.password ||
    configured.pathname !== '/' || configured.search || configured.hash) throw new HomesFailure(400, 'validation');
  const origin = configured.origin;
  // The supplied options carry app identity only. Cookie and Origin must never be
  // inherited from a caller's headers or sent to an unrelated photo URL.
  const appHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers)) {
    if (name.toLowerCase() === 'user-agent') appHeaders['User-Agent'] = value;
    if (name.toLowerCase() === 'x-realti-app') appHeaders['X-Realti-App'] = value;
  }
  let rateFailure: HomesFailure | null = null;

  async function request<Data>(
    path: string,
    schema: z.ZodType<{ ok: true; data: Data } | FailureEnvelope>,
    method: 'GET' | 'PUT' | 'DELETE',
    body?: string,
    signal?: AbortSignal,
  ): Promise<Data> {
    if (signal?.aborted) throw new HomesFailure(0, 'server_error');
    if (rateFailure && Date.now() < rateFailure.retryAt) {
      throw new HomesFailure(rateFailure.status, rateFailure.code, rateFailure.retryAt);
    }
    rateFailure = null;
    const controller = new AbortController();
    const abort = () => controller.abort();
    let sent = false;
    const mutation = method !== 'GET';
    const interrupted = () => new HomesFailure(0, 'server_error', 0, mutation && sent);
    function active() { if (controller.signal.aborted) throw interrupted(); }
    let rejectAbort!: () => void;
    const cancelled = new Promise<never>((_resolve, reject) => { rejectAbort = () => reject(interrupted()); });
    controller.signal.addEventListener('abort', rejectAbort, { once: true });
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 20_000);
    async function work() {
      const cookie = await options.getCookie();
      active();
      const headers = { ...appHeaders, Accept: 'application/json', Cookie: cookie,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
      sent = true;
      const response = await fetch(`${origin}${path}`, {
        method, body, headers, credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      active();
      if (response.redirected || response.url && new URL(response.url).origin !== origin) {
        throw new HomesFailure(500, 'server_error', 0, mutation);
      }
      const limited = response.status === 429 || response.status === 503;
      const retryAt = limited ? retryDeadline(response.headers.get('Retry-After')) : 0;
      function malformed() {
        const failure = new HomesFailure(500, 'server_error', retryAt, mutation);
        if (limited) rateFailure = failure;
        return failure;
      }
      let value: unknown;
      try { value = await response.json(); }
      catch {
        active();
        throw malformed();
      }
      active();
      const parsed = schema.safeParse(value);
      if (!parsed.success || response.ok !== parsed.data.ok) throw malformed();
      if (!parsed.data.ok) {
        const failure = new HomesFailure(response.status, parsed.data.code, retryAt);
        if (limited) rateFailure = failure;
        throw failure;
      }
      return parsed.data.data;
    }
    try { return await Promise.race([work(), cancelled]); }
    catch (error) {
      if (error instanceof HomesFailure) throw error;
      throw interrupted();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', rejectAbort);
    }
  }

  const collection = (searchId: string) => `/api/v1/searches/${validId(searchId)}/homes`;
  const home = (searchId: string, homeId: string) => `${collection(searchId)}/${validId(homeId)}`;
  return {
    async load(path: string, signal?: AbortSignal): Promise<HomesListData> {
      const match = typeof path === 'string' ? listPath.exec(path) : null;
      if (!match) throw new HomesFailure(400, 'validation');
      // URL normalizes query encoding without ever resolving an untrusted host or path.
      const query = new URL(path, origin).search;
      return request(`${collection(match[1])}${query}`, homesListResponseSchema, 'GET', undefined, signal);
    },
    async vote(searchId: string, homeId: string, vote: 'yes' | 'maybe' | 'no' | null, signal?: AbortSignal): Promise<Record<string, never>> {
      const path = `${home(searchId, homeId)}/vote`;
      if (vote === null) return request(path, voteResponseSchema, 'DELETE', undefined, signal);
      const parsed = voteRequestSchema.safeParse({ vote });
      if (!parsed.success) throw new HomesFailure(400, 'validation');
      return request(path, voteResponseSchema, 'PUT', JSON.stringify(parsed.data), signal);
    },
    async removeHome(searchId: string, homeId: string, signal?: AbortSignal): Promise<{ homeId: string }> {
      return request(home(searchId, homeId), removeHomeResponseSchema, 'DELETE', undefined, signal);
    },
    async removeHomes(searchId: string, homeIds: string[], signal?: AbortSignal): Promise<{ removed: string[]; kept: string[]; missing: string[] }> {
      const path = collection(searchId);
      const parsed = removeHomesRequestSchema.safeParse({ homeIds });
      if (!parsed.success) throw new HomesFailure(400, 'validation');
      return request(path, removeHomesResponseSchema, 'DELETE', JSON.stringify(parsed.data), signal);
    },
    async photoSource(value: string): Promise<{ uri: string; headers?: Record<string, string> }> {
      let url: URL;
      try { url = new URL(value, origin); }
      catch { throw new HomesFailure(400, 'validation'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new HomesFailure(400, 'validation');
      const id = url.pathname.slice('/api/photos/'.length);
      if (url.origin !== origin || url.pathname !== `/api/photos/${id}` || !uuid.test(id) || url.search || url.hash) return { uri: url.href };
      return { uri: url.href, headers: { ...appHeaders, Cookie: await options.getCookie() } };
    },
  };
}
