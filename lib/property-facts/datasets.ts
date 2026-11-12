import "server-only";

export async function propertyFactsDataset(sourceId: string): Promise<unknown> {
  if (sourceId === "epa.radon") return (await import("../../data/property-facts/radon.json")).default;
  return null;
}
