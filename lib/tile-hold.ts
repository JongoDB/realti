type HoldPointer = {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
  excluded?: boolean;
};

type MovePointer = Pick<HoldPointer, "pointerId" | "clientX" | "clientY">;

export function createTileHold(onFire: () => void) {
  let origin: MovePointer | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let suppressClick = false;
  let disposed = false;

  function cancel(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    origin = undefined;
  }

  return {
    pointerDown(pointer: HoldPointer): void {
      if (disposed) return;

      // A fresh input must never inherit a previous hold's swallowed click.
      suppressClick = false;
      if (origin) {
        if (origin.pointerId !== pointer.pointerId) cancel();
        return;
      }
      if (
        !pointer.isPrimary || pointer.excluded ||
        (pointer.pointerType !== "touch" && pointer.pointerType !== "pen")
      ) return;

      origin = {
        pointerId: pointer.pointerId,
        clientX: pointer.clientX,
        clientY: pointer.clientY,
      };
      timer = setTimeout(() => {
        timer = undefined;
        suppressClick = true;
        onFire();
      }, 500);
    },

    pointerMove(pointer: MovePointer): void {
      if (!origin || origin.pointerId !== pointer.pointerId) return;
      const dx = pointer.clientX - origin.clientX;
      const dy = pointer.clientY - origin.clientY;
      if (Math.hypot(dx, dy) > 10) cancel();
    },

    pointerUp(pointerId: number): void {
      if (origin?.pointerId === pointerId) cancel();
    },

    // Scroll and pointercancel stop the hold, preserving a fired release click.
    cancel,

    consumeClick(): boolean {
      const consume = suppressClick;
      suppressClick = false;
      return consume;
    },

    dispose(): void {
      cancel();
      suppressClick = false;
      disposed = true;
    },
  };
}
