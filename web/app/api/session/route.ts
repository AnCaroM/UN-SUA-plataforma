import { NextResponse, type NextRequest } from "next/server";
import { accessIdentity } from "../../../lib/require-access";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const { identity, response } = await accessIdentity(request);
  if (response) return response;
  return NextResponse.json(identity, { headers: { "Cache-Control": "private, no-store" } });
}
