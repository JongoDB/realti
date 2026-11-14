export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.E2E === "1") {
    const { assertLocalE2E } = await import("./lib/env-schema");
    assertLocalE2E(process.env);
    const [{ setMailerForTests }, { LocalMailer }, { setBlobStoreForTests, createMemoryBlobStore }] = await Promise.all([
      import("./lib/email/mailer"), import("./lib/email/local-mailer"), import("./lib/photos/blob-store"),
    ]);
    setMailerForTests(new LocalMailer());
    setBlobStoreForTests(createMemoryBlobStore());
  }
  const { getEnv } = await import("./lib/env");
  getEnv();
}
