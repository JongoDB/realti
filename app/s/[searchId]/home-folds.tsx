"use client";

export function HomeFolds() {
  function setOpen(open: boolean) {
    for (const node of document.querySelectorAll("details.home-fold")) {
      if (node instanceof HTMLDetailsElement) node.open = open;
    }
  }

  return (
    <div className="fold-actions">
      <button type="button" onClick={() => setOpen(true)}>
        Expand homes
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        Collapse homes
      </button>
    </div>
  );
}
