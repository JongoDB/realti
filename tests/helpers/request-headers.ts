export const testRequestHeaders = {
  current: new Headers(),
};

export function setTestRequestHeaders(headers: Headers) {
  testRequestHeaders.current = headers;
}
