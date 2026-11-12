import { isValidElement, type ReactElement } from "react";
import { PropertyFactsPanel } from "../../app/s/[searchId]/homes/[homeId]/property-facts-panel";

// Capture the actual client component props produced by the authorized server page.
export function propertyFactsElement(tree: unknown): ReactElement<Parameters<typeof PropertyFactsPanel>[0]> {
  let found: ReactElement<Parameters<typeof PropertyFactsPanel>[0]> | undefined;
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!isValidElement<{ children?: unknown }>(node)) return;
    if (node.type === PropertyFactsPanel) found = node as ReactElement<Parameters<typeof PropertyFactsPanel>[0]>;
    else visit(node.props.children);
  };
  visit(tree);
  if (!found) throw new Error("The actual detail page omitted Property facts");
  return found;
}
