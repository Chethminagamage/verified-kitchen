import type { Metadata } from "next";

import { localDate } from "@/modules/inspector/model/inspector.model";
import { InspectorService } from "@/modules/inspector/service/inspector.service";
import KitchensListView from "@/modules/inspector/view/KitchensListView";

export const metadata: Metadata = {
  title: "My kitchens",
};

export default async function InspectorHomePage() {
  const kitchens = await new InspectorService().kitchens();
  return <KitchensListView kitchens={kitchens} today={localDate(new Date(), "Asia/Colombo")} />;
}
