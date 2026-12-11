import { NextRequest } from "next/server";
import { requireCleaner } from "@/auth/cleaner";
import { declineOffer } from "@/domain/assignment/assignment-service";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";
import { captureServerEvent } from "@/lib/posthog-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/v1/cleaner/offers/{id}/decline — decline an active offer.
export async function POST(_req: NextRequest, ctx: { params: { id: string } }) {
  const requestId = newRequestId();
  try {
    const cleaner = await requireCleaner();
    await declineOffer(ctx.params.id, cleaner.cleanerId);
    await captureServerEvent({
      distinctId: cleaner.authUserId,
      event: "job_offer_declined",
      properties: { offer_id: ctx.params.id },
    });
    return ok({ result: "DECLINED" }, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
