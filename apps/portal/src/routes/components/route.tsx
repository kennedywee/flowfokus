import { Outlet, createFileRoute, notFound } from "@tanstack/react-router";
import { GalleryLayout } from "../../features/components/Gallery";

export const Route = createFileRoute("/components")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound();
  },
  head: () => ({ meta: [{ title: "Components · Flowfokus" }] }),
  component: () => (
    <GalleryLayout>
      <Outlet />
    </GalleryLayout>
  ),
});
