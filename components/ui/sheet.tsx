"use client";

import { createContext, useCallback, useContext, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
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

// true: Dialog (768px and up). false: bottom Drawer.
const SheetModeContext = createContext(false);

type SheetProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  children?: ReactNode;
};

function Sheet(props: SheetProps) {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  return (
    <SheetModeContext value={isDesktop}>
      {isDesktop ? <Dialog {...props} /> : <Drawer {...props} />}
    </SheetModeContext>
  );
}

function SheetTrigger(props: ComponentProps<typeof DialogTrigger>) {
  const Trigger = useContext(SheetModeContext) ? DialogTrigger : DrawerTrigger;
  return <Trigger {...props} />;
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
