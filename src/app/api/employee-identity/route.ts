import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/api";

const employeeRoles = ["admin", "hr", "supervisor"];

export async function POST(request: Request) {
  const auth = await requireApiUser(request, employeeRoles);
  if ("error" in auth) return auth.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body.action !== "string" || !body.args || typeof body.args !== "object" || Array.isArray(body.args)) {
    return NextResponse.json({ error: "Invalid Aadhaar review request." }, { status: 400 });
  }

  const { data, error } = await auth.supabase.rpc("employee_identity_for_session", {
    p_actor: auth.user.id,
    p_pin_session: auth.isPinSession,
    p_action: body.action,
    p_args: body.args,
  });

  if (!error) return NextResponse.json(data);
  if (error.code === "42501") {
    return NextResponse.json({ error: "Your account does not have access to this Aadhaar action." }, { status: 403 });
  }
  if (error.code === "23514") {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (["22P02", "22023", "P0002"].includes(error.code)) {
    return NextResponse.json({ error: "This Aadhaar review request is invalid or no longer available." }, { status: 400 });
  }

  return NextResponse.json({ error: "Could not complete the Aadhaar check or review. Please try again." }, { status: 500 });
}
