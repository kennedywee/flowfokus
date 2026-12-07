const REMOVED_PAGES = ["inbox", "agents", "check-in", "reports", "changelog", "soon", "settings/integrations"];

export function isRemovedPage(pathname: string, slug: string): boolean {
  const rest = pathname.replace(/\/$/, "").slice(`/${slug}/`.length);
  return pathname.startsWith(`/${slug}/`) && REMOVED_PAGES.includes(rest);
}
