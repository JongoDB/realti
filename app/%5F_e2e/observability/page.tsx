import { notFound } from "next/navigation";

// Only the local E2E loader includes the error fixture; normal builds return 404.
export default function Observability() { notFound(); }
