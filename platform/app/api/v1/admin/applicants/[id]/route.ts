import { NextRequest } from "next/server";
import { requireAdmin } from "@/auth/admin";
import { updateApplication, deleteApplication } from "@/domain/applicant/applicant-service";
import { updateApplicationSchema } from "@/validation/schemas";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";
import { captureServerEvent } from "@/lib/posthog-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// PATCH /api/v1/admin/applicants/{id} — change review status and/or add a note.
export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const admin = await requireAdmin(["SUPER_ADMIN", "OPERATIONS"]);
    const patch = updateApplicationSchema.parse(await req.json());
    const application = await updateApplication(ctx.params.id, patch, admin);
    if (patch.status !== undefined) {
      await captureServerEvent({
        distinctId: admin.authUserId,
        event: "applicant_status_changed",
        properties: { application_id: ctx.params.id, new_status: application.status },
      });
    }
    return ok({ status: application.status, admin_notes: application.admin_notes }, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}

// DELETE /api/v1/admin/applicants/{id} — delete a single application.
export async function DELETE(_req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    await requireAdmin(["SUPER_ADMIN", "OPERATIONS"]);
    const res = await deleteApplication(ctx.params.id);
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
