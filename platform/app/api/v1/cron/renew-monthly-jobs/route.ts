import { NextRequest } from "next/server";
import { processDueAutoRenewals } from "@/domain/job/renewal-service";
import { ok, handleError } from "@/http/response";
import { AppError } from "@/http/errors";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const requestId = newRequestId();
  try {
    const secret = process.env.CRON_SECRET;
    if (secret) {
      const auth = req.headers.get("authorization");
      if (auth !== `Bearer ${secret}`) {
        throw new AppError("UNAUTHORIZED", "Invalid cron secret.", 401);
      }
    }
    const res = await processDueAutoRenewals();
    return ok(res, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
