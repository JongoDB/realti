import { execFileSync } from "node:child_process";

// Shared-Mac fixture services stay in this range. A bind race fails the fixture;
// it must never stop another process or reuse its listener.
export function freeLoopbackPort() {
  for (let candidate = 55000; candidate <= 55999; candidate++) {
    try { execFileSync("lsof", ["-nP", `-iTCP:${candidate}`, "-sTCP:LISTEN"], { stdio: "ignore" }); }
    catch (error) {
      if (error.status !== 1) throw error;
      return candidate;
    }
  }
  throw new Error("no free local fixture port in 55000–55999");
}
