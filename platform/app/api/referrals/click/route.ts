import { NextRequest } from "next/server";
import { recordReferralClick } from "@/domain/marketer/marketer-service";
import { referralClickSchema } from "@/validation/schemas";
import { ok } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const body = referralClickSchema.parse(await req.json());
    const res = await recordReferralClick(body.username, body.landing_path);
    return ok(res, requestId);
  } catch {
    // Non-blocking: never break customer browsing on click tracking errors
    return ok({ recorded: false }, requestId);
  }
}
