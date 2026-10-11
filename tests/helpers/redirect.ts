export async function redirectPath(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    if (typeof error === "object" && error !== null && "digest" in error) {
      const digest = String((error as { digest: unknown }).digest);
      const match = digest.match(/^NEXT_REDIRECT;[^;]*;([^;]*);/);
      if (match?.[1]) return decodeURIComponent(match[1]);
      if (digest === "NEXT_NOT_FOUND") throw error;
    }
    throw error;
  }
  throw new Error("expected redirect");
}
