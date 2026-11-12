// Runtime fixture transport lives beside the app boundary, never under tests/.
// RLT-54's disabled/link adapters issue no HTTP. Later adapter PRs add explicit fixtures.
export const e2ePropertyFactsFetch: typeof fetch = async () => {
  throw new Error("unknown_property_facts_fixture");
};
