import { redirect } from "next/navigation";
import { getAdminContext } from "@/auth/admin";
import { getAdminNavCounts } from "@/domain/admin/overview-service";
import { getAdminMarketersOverview } from "@/domain/marketer/marketer-service";
import AdminShell from "../_components/AdminShell";
import AdminMarketersClient from "./AdminMarketersClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminMarketersPage() {
  const admin = await getAdminContext();
  if (!admin) redirect("/admin/login?next=/admin/marketers");

  const [overview, navCounts] = await Promise.all([
    getAdminMarketersOverview(),
    getAdminNavCounts(),
  ]);

  return (
    <AdminShell
      who={`${admin.fullName} · ${admin.role}`}
      active="marketers"
      navCounts={navCounts}
      breadcrumbs={[{ label: "Marketers (20%)" }]}
      title="Marketers & Affiliates (20%)"
      subtitle="Manage referral partners, log WhatsApp [Ref: username] leads, track 50% downpayments, and pay out eligible commissions."
    >
      <AdminMarketersClient initialData={overview} />
    </AdminShell>
  );
}
