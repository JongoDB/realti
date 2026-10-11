export default async function SearchLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ searchId: string }>;
}) {
  const { searchId } = await params;
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex flex-1 flex-col">{children}</div>
      <nav className="sticky bottom-0 flex h-11 bg-white">
        <a className="inline-flex h-11 min-h-11 flex-1 items-center justify-center" href={`/s/${searchId}`}>
          Homes
        </a>
        <a className="inline-flex h-11 min-h-11 flex-1 items-center justify-center" href={`/s/${searchId}/offers`}>
          Offers
        </a>
        <a className="inline-flex h-11 min-h-11 flex-1 items-center justify-center" href={`/s/${searchId}/criteria`}>
          Criteria
        </a>
        <a className="inline-flex h-11 min-h-11 flex-1 items-center justify-center" href={`/s/${searchId}/members`}>
          Members
        </a>
      </nav>
    </div>
  );
}
