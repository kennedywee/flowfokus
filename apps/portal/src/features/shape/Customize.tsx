import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";
import { useOrganization } from "../../lib/organization";
import { CustomizePanel } from "./CustomizePanel";
import { useShape } from "./shape";

const icon = { "aria-hidden": true, focusable: false } as const;

export function useInlinePanel(): boolean {
  const { isMobile, isRail } = useSidebar();
  return useShape().customizing && !isMobile && !isRail;
}

function useStartCustomizing() {
  const { customize } = useShape();
  const { setOpen } = useSidebar();
  return () => {
    setOpen(true);
    customize(true);
  };
}

export function CustomizeButton({ onOpen, bar = false, page = false }: { onOpen?: () => void; bar?: boolean; page?: boolean }) {
  const { allowed } = useShape();
  const { shape } = useOrganization();
  const start = useStartCustomizing();
  if (!allowed || shape?.empty) return null;
  const open = () => {
    onOpen?.();
    start();
  };
  if (bar) {
    return (
      <Button type="button" variant="ghost" size="icon-compact" aria-label="Customize" onClick={open}>
        <Icon name="edit" {...icon} />
      </Button>
    );
  }
  if (page) {
    return (
      <Button type="button" variant="secondary" size="compact" onClick={open}>
        Customize
      </Button>
    );
  }
  return (
    <SidebarMenuButton type="button" tooltip="Customize" className="nav-item--button" onClick={open}>
      <Icon name="edit" {...icon} />
      <span className="nav-item__label">Customize</span>
    </SidebarMenuButton>
  );
}

export function SetUpLink({ onOpen, bar = false }: { onOpen?: () => void; bar?: boolean }) {
  const { slug, shape } = useOrganization();
  if (!shape || shape.revision === null || shape.missing.length === 0) return null;
  const left = (
    <span className="nav-item__count">
      <span className="visually-hidden">, left to do: </span>
      {shape.missing.length}
    </span>
  );
  if (bar) {
    return (
      <Link to="/$org/start" params={{ org: slug }} className="top-nav__page">
        Set up
        {left}
      </Link>
    );
  }
  return (
    <SidebarMenuButton tooltip="Set up" render={<Link to="/$org/start" params={{ org: slug }} onClick={onOpen} />}>
      <Icon name="check" {...icon} />
      <span className="nav-item__label">Set up</span>
      {left}
    </SidebarMenuButton>
  );
}

export function CustomizeSheet() {
  const { customizing, panelOpen, openPanel } = useShape();
  const inline = useInlinePanel();
  if (!customizing || inline) return null;
  return (
    <Sheet open={panelOpen} onOpenChange={openPanel}>
      <SheetContent className="shape-sheet">
        <SheetTitle className="visually-hidden">Customize</SheetTitle>
        <div className="sidebar">
          <CustomizePanel onLeave={() => openPanel(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function CustomizeBar() {
  const { customizing, customize, panelOpen, openPanel, undo, saving } = useShape();
  const { shape } = useOrganization();
  const inline = useInlinePanel();
  if (!customizing || inline || panelOpen) return null;
  return (
    <div className="shape-bar" role="group" aria-label="Customize">
      <Button type="button" variant="secondary" size="compact" onClick={() => openPanel(true)}>
        Navigation
      </Button>
      <Button type="button" variant="secondary" size="compact" disabled={!shape?.can_undo || saving} onClick={() => void undo()}>
        Undo
      </Button>
      <Button type="button" size="compact" onClick={() => customize(false)}>
        Done
      </Button>
    </div>
  );
}
