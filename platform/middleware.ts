/**
 * Session refresh + admin route gate. Refreshes the Supabase Auth session on
 * every request (so server components see a valid token) and redirects
 * unauthenticated users away from /admin. Role authorization is still enforced
 * server-side in each admin handler (Blueprint §6, §14) — this is only a
 * first-line visibility gate.
 */
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";

type CookieToSet = { name: string; value: string; options?: CookieOptions };

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // Redirect legacy /cleaner/* routes cleanly to /pro/* before touching auth.
  if (path === "/cleaner" || path.startsWith("/cleaner/")) {
    const proUrl = request.nextUrl.clone();
    proUrl.pathname = path === "/cleaner" ? "/pro" : `/pro${path.slice("/cleaner".length)}`;
    return NextResponse.redirect(proUrl, 308);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // `getSession()` reads cookie state locally in ~0ms when the JWT is still valid,
  // and automatically calls Supabase Auth to refresh cookies only when nearing expiry.
  // Full cryptographic `getUser()` + DB role verification runs server-side in
  // `getAdminContext()` / `getCleanerContext()` (Blueprint §6, §14).
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const isAdminArea = path.startsWith("/admin") && path !== "/admin/login";
  const isProArea =
    (path === "/pro" || path.startsWith("/pro/")) &&
    path !== "/pro/login" &&
    !path.startsWith("/pro/onboard");
  const isMarketerDashboard = path === "/marketer/dashboard" || path.startsWith("/marketer/dashboard/");

  if ((isAdminArea || isProArea || isMarketerDashboard) && !session) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = isProArea
      ? "/pro/login"
      : isMarketerDashboard
        ? "/marketer/login"
        : "/admin/login";
    loginUrl.searchParams.set("next", path);
    return NextResponse.redirect(loginUrl);
  }

  return response;
}

export const config = {
  // Run on admin/pro/marketer-dashboard/legacy-cleaner pages; skip static assets.
  matcher: ["/admin/:path*", "/pro/:path*", "/marketer/dashboard/:path*", "/cleaner/:path*"],
};
