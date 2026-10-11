import { SearchNav } from "./search-nav";

export default async function SearchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ searchId: string }>;
}) {
  const { searchId } = await params;
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      <SearchNav searchId={searchId} />
    </div>
  );
}
