import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { updateInvoiceJobTransport } from "@/domain/job/invoice-job-service";
import { updateJobTransportSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/v1/admin/jobs/{id}/transport — Toggle & set optional Cleanse-covered
// transport support for a job (does NOT affect the 70% cleaner pool or Payouts Desk).
export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = updateJobTransportSchema.parse(await req.json());
    const result = await updateInvoiceJobTransport(ctx.params.id, input, admin);
    return ok(result, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
