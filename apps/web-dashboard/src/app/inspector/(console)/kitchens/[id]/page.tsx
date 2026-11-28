import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { parseTimelineDays } from "@/modules/inspector/model/inspector.model";
import { InspectorAccessError } from "@/modules/inspector/repository/inspector.repository";
import { InspectorService } from "@/modules/inspector/service/inspector.service";
import KitchenView from "@/modules/inspector/view/KitchenView";

export const metadata: Metadata = {
  title: "Kitchen",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InspectorKitchenPage({ params, searchParams }: PageProps<"/inspector/kitchens/[id]">) {
  const { id } = await params;
  const { days, recorded } = await searchParams;
  if (!UUID.test(id)) notFound();

  let page;
  try {
    page = await new InspectorService().kitchenPage(id, parseTimelineDays(days));
  } catch (error) {
    // A kitchen that is not assigned to this inspector looks the same as one that does not exist.
    if (error instanceof InspectorAccessError) notFound();
    throw error;
  }
  if (!page) notFound();

  return <KitchenView {...page} recorded={recorded === "1"} />;
}
