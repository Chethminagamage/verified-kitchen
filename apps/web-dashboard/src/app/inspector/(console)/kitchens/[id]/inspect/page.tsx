import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { Card, PageHeader } from "@/modules/admin/view/components/ui";
import { localDate } from "@/modules/inspector/model/inspector.model";
import { InspectorAccessError, InspectorRepository } from "@/modules/inspector/repository/inspector.repository";
import InspectionForm from "@/modules/inspector/view/components/InspectionForm";

export const metadata: Metadata = {
  title: "Record inspection",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function RecordInspectionPage({ params }: PageProps<"/inspector/kitchens/[id]/inspect">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  let kitchen;
  try {
    kitchen = await new InspectorRepository().kitchen(id);
  } catch (error) {
    if (error instanceof InspectorAccessError) notFound();
    throw error;
  }
  if (!kitchen) notFound();

  const today = localDate(new Date(), kitchen.timezone);
  const min = new Date(`${today}T00:00:00Z`);
  min.setUTCDate(min.getUTCDate() - 30);

  return (
    <div className="mx-auto max-w-3xl">
      <Link href={`/inspector/kitchens/${id}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {kitchen.name}
      </Link>
      <PageHeader
        eyebrow={[kitchen.code, kitchen.licenceNumber && `Licence ${kitchen.licenceNumber}`].filter(Boolean).join(" · ")}
        title="Record inspection"
        description={`Your official inspection of ${kitchen.name}.`}
      />
      <Card>
        <InspectionForm kitchenId={id} timeZone={kitchen.timezone} today={today} minDate={min.toISOString().slice(0, 10)} />
      </Card>
    </div>
  );
}
