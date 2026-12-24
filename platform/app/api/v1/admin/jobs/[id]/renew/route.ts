import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { renewInvoiceJobForNextMonth } from "@/domain/job/renewal-service";
import { renewJobSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin();
    const { status } = renewJobSchema.parse(await req.json().catch(() => ({})));
    const res = await renewInvoiceJobForNextMonth(ctx.params.id, { status }, admin);
    return ok(res, requestId, 201);
  } catch (err) {
    return handleError(err, requestId);
  }
}
