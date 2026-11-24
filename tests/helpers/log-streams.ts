import { vi } from "vitest";

/** Capture both default app streams, retaining lines after restoring the spies. */
export function captureLogStreams() {
  const lines: string[] = [];
  const stdout = vi.spyOn(console, "log").mockImplementation((...args) => { lines.push(args.map(String).join(" ")); });
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(line => { lines.push(String(line)); return true; });
  return {
    stdout,
    stderr,
    lines: () => [...lines],
    restore() { stdout.mockRestore(); stderr.mockRestore(); },
  };
}
