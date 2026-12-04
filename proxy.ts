import { NextResponse, type NextRequest } from "next/server";

// Password gate (HTTP Basic auth, any username). Every video costs money, so the site is never open:
// with no APP_PASSWORD set it only answers on localhost.
export function proxy(req: NextRequest) {
  const pw = process.env.APP_PASSWORD?.trim();
  const host = req.headers.get("host") || "";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  if (!pw) {
    return local ? NextResponse.next() : new NextResponse("Set APP_PASSWORD to use this site.", { status: 503 });
  }
  const auth = req.headers.get("authorization") || "";
  if (auth.startsWith("Basic ")) {
    const [, pass] = atob(auth.slice(6)).split(/:(.*)/s);
    if (pass === pw) return NextResponse.next();
  }
  return new NextResponse("Password required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="VOLT BRX Video Studio"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
