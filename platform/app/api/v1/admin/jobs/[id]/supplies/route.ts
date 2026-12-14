import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { updateInvoiceJobSupplies } from "@/domain/job/invoice-job-service";
import { updateJobSuppliesSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/v1/admin/jobs/{id}/supplies — Update actual supplies spent on a
// non-regular cleaning order and recalculate 70% cleaner payout + profit margin.
export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = updateJobSuppliesSchema.parse(await req.json());
    const result = await updateInvoiceJobSupplies(ctx.params.id, input, admin);
    return ok(result, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
