import { requireApiUser, UUID_RE, type ApiUser } from "@/lib/auth/api";
import { validIsoDate } from "@/lib/date-format";
import { employmentDateInIndia, employmentStints, type EmploymentBreak } from "@/lib/employee-employment-history";
import { attendanceDays, parseEmployeePunchReport } from "@/lib/employee-punch-report";

const roles = ["admin", "hr", "supervisor"];
const stanmore = (estate: string | null) => /^stanmore(?: estate)?$/i.test(estate?.trim() ?? "");
const message = (error: string, status: number) => Response.json({ error }, { status });

type Employee = { id: string; estate_name: string; date_of_joining: string | null; employment_breaks: EmploymentBreak[] };
type Client = Extract<Awaited<ReturnType<typeof requireApiUser>>, { user: ApiUser }>["supabase"];

async function loadEmployee(supabase: Client, user: ApiUser, id: unknown) {
  if (typeof id !== "string" || !UUID_RE.test(id)) return { response: message("Select a valid employee.", 400) };
  const { data, error } = await supabase.from("estate_employees")
    .select("id, estate_name, date_of_joining, employment_breaks").eq("id", id).is("merged_into", null).maybeSingle<Employee>();
  if (error) return { response: message("Could not load this employee.", 500) };
  if (!data) return { response: message("Employee no longer exists.", 404) };
  if (user.role === "supervisor" && (!stanmore(user.estate) || !stanmore(data.estate_name))) {
    return { response: message("Attendance access is limited to Stanmore Estate supervisors.", 403) };
  }
  return { employee: data };
}

export async function GET(request: Request) {
  const auth = await requireApiUser(request, roles);
  if ("error" in auth) return auth.error;
  const result = await loadEmployee(auth.supabase, auth.user, new URL(request.url).searchParams.get("employee"));
  if (result.response) return result.response;
  const id = result.employee.id;
  const [mapping, totals, reviews] = await Promise.all([
    auth.supabase.from("estate_employee_punch_ids").select("device_code").eq("employee_id", id).maybeSingle(),
    auth.supabase.rpc("get_estate_employee_attendance_totals", { employee: id }),
    auth.supabase.from("estate_employee_attendance").select("work_date, review_reason")
      .eq("employee_id", id).not("review_reason", "is", null).is("approved_days", null)
      .order("work_date", { ascending: false }).limit(30),
  ]);
  if (mapping.error || totals.error || reviews.error) return message("Could not load attendance records.", 500);
  return Response.json({
    deviceCode: mapping.data?.device_code ?? "", totals: totals.data, reviews: reviews.data,
    canLinkDevice: stanmore(result.employee.estate_name),
  });
}

export async function PUT(request: Request) {
  const auth = await requireApiUser(request, roles);
  if ("error" in auth) return auth.error;
  const body = await request.json().catch(() => null);
  const code = typeof body?.deviceCode === "string" ? body.deviceCode.trim() : "";
  if (!/^[a-z0-9][a-z0-9 _/-]{0,63}$/i.test(code)) return message("Enter the employee ID exactly as it appears in the punch report.", 400);
  const result = await loadEmployee(auth.supabase, auth.user, body?.employeeId);
  if (result.response) return result.response;
  if (!stanmore(result.employee.estate_name)) return message("The punch-report import currently covers Stanmore Estate.", 400);
  const { error } = await auth.supabase.from("estate_employee_punch_ids")
    .upsert({ employee_id: result.employee.id, device_code: code }, { onConflict: "employee_id" });
  if (error?.code === "23505") return message("That punch-device ID is already linked to another employee.", 409);
  if (error) return message("Could not save the punch-device ID.", 500);
  return Response.json({ deviceCode: code });
}

export async function POST(request: Request) {
  const auth = await requireApiUser(request, roles);
  if ("error" in auth) return auth.error;
  if (auth.user.role === "supervisor" && !stanmore(auth.user.estate)) return message("This is a Stanmore Estate attendance import.", 403);

  const form = await request.formData().catch(() => null);
  const file = form?.get("report");
  if (!(file instanceof File) || !/\.(csv|xlsx)$/i.test(file.name) || file.size > 1_048_576) {
    return message("Choose a Shift wise attendance Excel or CSV file of up to 1 MB.", 400);
  }

  let report: ReturnType<typeof parseEmployeePunchReport>;
  try {
    report = parseEmployeePunchReport(/\.csv$/i.test(file.name) ? await file.text() : await file.arrayBuffer());
  } catch (error) {
    return message(error instanceof Error ? error.message : "Could not read the attendance report.", 400);
  }
  if (!report.days.length) return message("No attendance dates were found in the report.", 400);

  const { data, error } = await auth.supabase.from("estate_employee_punch_ids")
    .select("device_code, estate_employees!inner(id, estate_name)").is("estate_employees.merged_into", null);
  if (error) return message("Could not check employee punch-device IDs.", 500);
  const mappings = new Map<string, string>();
  for (const row of data ?? []) {
    const record = Array.isArray(row.estate_employees) ? row.estate_employees[0] : row.estate_employees;
    if (record && stanmore(record.estate_name)) mappings.set(row.device_code, record.id);
  }

  const today = employmentDateInIndia();
  const unmatched = new Map<string, string>();
  let futureRows = 0;
  const rows = report.days.flatMap(({ employeeCode, employeeName, date, evidence }) => {
    if (date > today) {
      futureRows++;
      return [];
    }
    const employeeId = mappings.get(employeeCode);
    if (!employeeId) {
      unmatched.set(employeeCode, employeeName);
      return [];
    }
    return [{
      employee_id: employeeId, work_date: date,
      working_minutes: evidence.kind === "complete" ? evidence.minutes : null,
      calculated_days: evidence.kind === "complete" ? attendanceDays(evidence.minutes) : evidence.kind === "no-punches" ? 0 : null,
      review_reason: evidence.kind === "review" ? evidence.reason : null,
    }];
  });

  if (rows.length) {
    const saved = await auth.supabase.from("estate_employee_attendance").upsert(rows, { onConflict: "employee_id,work_date" });
    if (saved.error) return message("Could not save the attendance report. Try uploading it again.", 500);
  }
  return Response.json({ saved: rows.length, futureRows, invalidRows: report.invalidRows, unmatched: [...unmatched] });
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser(request, roles);
  if ("error" in auth) return auth.error;
  const body = await request.json().catch(() => null);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (!validIsoDate(body?.date) || ![0, 0.5, 1].includes(body?.days) || !note || note.length > 500) {
    return message("Choose a date and day count and enter the reason for the approved correction.", 400);
  }
  const result = await loadEmployee(auth.supabase, auth.user, body.employeeId);
  if (result.response) return result.response;
  const employee = result.employee;
  const today = employmentDateInIndia();
  const stints = employmentStints(employee.date_of_joining, employee.employment_breaks, today);
  if (body.date > today || !stints.some(({ start, end }) => body.date >= start && (!end || body.date < end))) {
    return message("Choose a date during an employment period, up to today.", 400);
  }

  const { error } = await auth.supabase.from("estate_employee_attendance").upsert({
    employee_id: employee.id, work_date: body.date, approved_days: body.days,
    approval_note: note, approved_by: auth.user.id, approved_at: new Date().toISOString(),
  }, { onConflict: "employee_id,work_date" });
  if (error) return message("Could not save the approved correction.", 500);
  return Response.json({ saved: true });
}
