import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { updateInvoicePaymentByInvoiceId } from "@/domain/job/invoice-job-service";
import { updateClientPaymentSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/v1/admin/invoices/{id}/payment — 1-click update of client payment state from /admin/invoices.
export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const input = updateClientPaymentSchema.parse(await req.json());
    const res = await updateInvoicePaymentByInvoiceId(ctx.params.id, input, admin);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
