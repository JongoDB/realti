// Production and ordinary local builds contain only the in-process mailer.
// The guarded local E2E build replaces this module via a Next loader.
export { MemoryMailer as LocalMailer } from "./memory-mailer";
