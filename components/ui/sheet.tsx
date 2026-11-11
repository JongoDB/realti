"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";

const DESKTOP_QUERY = "(min-width: 768px)";

function useMediaQuery(query: string) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// The history entry an open sheet adds, so the Back gesture closes it (docs/specs/ui-overhaul.md
// § Accessibility). Next's patched pushState copies its own router keys into this state, so
// the entry still restores the page. Depth counts open sheets, so Back closes only the top one.
type SheetEntry = { realtiSheet: string; realtiSheetDepth: number };

type PushedEntry = {
  id: string;
  depth: number;
  href: string;
  // Navigation API key, where the browser has one. A router refresh while the sheet is open
  // replaces the entry's state and drops our keys, but keeps the entry's key.
  key: string | undefined;
};

type NavigationWindow = { navigation?: { currentEntry?: { key: string } | null } };

function currentEntryKey() {
  return (window as NavigationWindow).navigation?.currentEntry?.key;
}

function sheetDepth(state: unknown) {
  const depth = (state as Partial<SheetEntry> | null)?.realtiSheetDepth;
  return typeof depth === "number" ? depth : 0;
}

// True while the sheet's own entry is the current one: nothing navigated or went Back since.
function isCurrentEntry(entry: PushedEntry) {
  if ((window.history.state as Partial<SheetEntry> | null)?.realtiSheet === entry.id) return true;
  return entry.key !== undefined && currentEntryKey() === entry.key && window.location.href === entry.href;
}

function useSheetHistory(open: boolean, close: () => void) {
  const id = useId();
  const pushed = useRef<PushedEntry | null>(null);
  const mounted = useRef(false);
  const onBack = useEffectEvent(close);

  useEffect(() => {
    if (!open) {
      // Closed some other way (Escape, a close button, the overlay, or code): take back the
      // entry, so history doesn't grow, unless something has already moved past it.
      const entry = pushed.current;
      pushed.current = null;
      if (entry && isCurrentEntry(entry)) window.history.back();
      return;
    }
    // Strict Mode runs this twice on mount; the ref keeps that to one entry.
    if (!pushed.current) {
      const depth = sheetDepth(window.history.state) + 1;
      const state: SheetEntry = { realtiSheet: id, realtiSheetDepth: depth };
      window.history.pushState(state, "");
      pushed.current = { id, depth, href: window.location.href, key: currentEntryKey() };
    }
    const entry = pushed.current;
    const onPopState = () => {
      // Back (or a jump further back) left this sheet's entry: it is gone, so just close.
      if (sheetDepth(window.history.state) >= entry.depth) return;
      if (pushed.current === entry) pushed.current = null;
      onBack();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [open, id]);

  // Unmounted while open without navigating (its parent dropped it): take back the entry too.
  // Wait a tick, because Strict Mode unmounts and remounts once on purpose.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const entry = pushed.current;
      if (!entry) return;
      window.setTimeout(() => {
        if (mounted.current || pushed.current !== entry) return;
        pushed.current = null;
        if (isCurrentEntry(entry)) window.history.back();
      }, 0);
    };
  }, []);
}

// true: Dialog (768px and up). false: bottom Drawer.
const SheetModeContext = createContext(false);

type SheetProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  children?: ReactNode;
};

// Holds the open state itself (controlled or not, as Radix does), so crossing 768px swaps the
// Drawer for the Dialog without closing the sheet. The content remounts in the new primitive,
// so state kept inside it (uncontrolled inputs) resets; keep form state above SheetContent if
// it has to survive a rotation or a window resize.
function Sheet({ open: openProp, defaultOpen = false, onOpenChange, modal, children }: SheetProps) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  useSheetHistory(open, () => setOpen(false));

  const Root = isDesktop ? Dialog : Drawer;
  return (
    <SheetModeContext value={isDesktop}>
      <Root open={open} onOpenChange={setOpen} modal={modal}>
        {children}
      </Root>
    </SheetModeContext>
  );
}

function SheetTrigger(props: ComponentProps<typeof DialogTrigger>) {
  const isDesktop = useContext(SheetModeContext);
  const Trigger = isDesktop ? DialogTrigger : DrawerTrigger;
  return <Trigger data-sheet-mode={isDesktop ? "dialog" : "drawer"} {...props} />;
}

// Always render a SheetTitle inside; hide it with className="sr-only" when the design has no visible title.
function SheetContent(props: ComponentProps<typeof DialogContent>) {
  const Content = useContext(SheetModeContext) ? DialogContent : DrawerContent;
  return <Content {...props} />;
}

function SheetHeader(props: ComponentProps<"div">) {
  const Header = useContext(SheetModeContext) ? DialogHeader : DrawerHeader;
  return <Header {...props} />;
}

function SheetFooter(props: ComponentProps<"div">) {
  const Footer = useContext(SheetModeContext) ? DialogFooter : DrawerFooter;
  return <Footer {...props} />;
}

function SheetTitle(props: ComponentProps<typeof DialogTitle>) {
  const Title = useContext(SheetModeContext) ? DialogTitle : DrawerTitle;
  return <Title {...props} />;
}

function SheetDescription(props: ComponentProps<typeof DialogDescription>) {
  const Description = useContext(SheetModeContext) ? DialogDescription : DrawerDescription;
  return <Description {...props} />;
}

function SheetClose(props: ComponentProps<typeof DialogClose>) {
  const Close = useContext(SheetModeContext) ? DialogClose : DrawerClose;
  return <Close {...props} />;
}

export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  useMediaQuery,
};
