import { redirect } from "next/navigation";
import { getMarketerContext } from "@/auth/marketer";
import { getMarketerDashboard } from "@/domain/marketer/marketer-service";
import MarketerDashboardClient from "./MarketerDashboardClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function MarketerDashboardPage() {
  const marketer = await getMarketerContext();
  if (!marketer) redirect("/marketer/login?next=/marketer/dashboard");

  const data = await getMarketerDashboard(marketer);

  return (
    <MarketerDashboardClient
      marketer={{
        id: marketer.marketerId,
        fullName: marketer.fullName,
        username: marketer.username,
        phone: marketer.phone,
        email: marketer.email,
        status: marketer.status,
        bankName: marketer.bankName,
        bankAccountNumber: marketer.bankAccountNumber,
        bankAccountName: marketer.bankAccountName,
      }}
      initialData={data}
    />
  );
}
