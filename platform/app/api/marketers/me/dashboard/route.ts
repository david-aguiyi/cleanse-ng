import { requireMarketer } from "@/auth/marketer";
import { getMarketerDashboard } from "@/domain/marketer/marketer-service";
import { ok, handleError } from "@/http/response";
import { newRequestId } from "@/observability/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const requestId = newRequestId();
  try {
    const marketer = await requireMarketer();
    const data = await getMarketerDashboard(marketer);
    return ok(data, requestId);
  } catch (err) {
    return handleError(err, requestId);
  }
}
