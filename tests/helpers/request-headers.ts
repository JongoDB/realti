export const testRequestHeaders = {
  current: new Headers(),
};

export function setTestRequestHeaders(headers: Headers) {
  testRequestHeaders.current = headers;
}

export type DeletedCookie = { name: string; path?: string; secure?: boolean };

// What server code passed to (await cookies()).delete, in order (tests/setup.ts records it).
export const deletedTestCookies: DeletedCookie[] = [];
