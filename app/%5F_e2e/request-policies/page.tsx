import { notFound } from "next/navigation";

// The local E2E loader replaces this module at build time. Ordinary builds serve only a 404.
export default function RequestPolicies() {
  notFound();
}
