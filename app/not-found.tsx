import Link from "next/link";

export default function NotFound() {
  return (
    <main className="legacy flex flex-col gap-4">
      <p className="mark">Realti</p>
      <h1>Not found</h1>
      <p>That page is not available.</p>
      <Link href="/">Back home</Link>
    </main>
  );
}
