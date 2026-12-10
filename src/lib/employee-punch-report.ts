import { read, utils } from "xlsx";
import { parseAppDate } from "./date-format";

type PunchEvidence =
  | { kind: "complete"; minutes: number }
  | { kind: "no-punches" }
  | { kind: "review"; reason: "incomplete punches" | "invalid working hours" | "conflicting rows" };

export type PunchReportDay = {
  employeeCode: string;
  employeeName: string;
  date: string;
  evidence: PunchEvidence;
};

const requiredColumns = ["employee id", "date", "first punch", "last punch", "total working hours"] as const;

function punchEvidence(first: string, last: string, hours: string): PunchEvidence {
  const firstPunch = first === "-" ? "" : first;
  const lastPunch = last === "-" ? "" : last;
  if (!firstPunch && !lastPunch && ["", "-", "0h", "0h 0m"].includes(hours)) return { kind: "no-punches" };
  if (!firstPunch || !lastPunch || firstPunch === lastPunch) return { kind: "review", reason: "incomplete punches" };

  const duration = /^(?:(\d+)\s*h(?:\s+(\d+)\s*m)?|(\d+)\s*m)$/i.exec(hours);
  const minutes = duration ? Number(duration[1] ?? 0) * 60 + Number(duration[2] ?? duration[3] ?? 0) : 0;
  if (!Number.isSafeInteger(minutes) || minutes <= 0 || minutes > 24 * 60) {
    return { kind: "review", reason: "invalid working hours" };
  }
  return { kind: "complete", minutes };
}

export function parseEmployeePunchReport(source: string | ArrayBuffer) {
  const workbook = typeof source === "string"
    ? read(source.replace(/^\uFEFF/, ""), { type: "string", raw: true })
    : read(source, { type: "array" });
  const sheetName = workbook.SheetNames.find((name) => name.trim().toLowerCase() === "shift wise attendance")
    ?? workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error("The attendance report is empty.");
  const rows = utils.sheet_to_json<string[]>(sheet, { header: 1, defval: "", raw: false, blankrows: true });
  const headerIndex = rows.findIndex((row) => {
    const labels = row.map((value) => String(value).trim().toLowerCase());
    return requiredColumns.every((column) => labels.includes(column));
  });
  if (headerIndex < 0) throw new Error("Use a Shift wise attendance report with employee ID, date, first and last punch, and total working hours.");

  const labels = rows[headerIndex].map((value) => String(value).trim().toLowerCase());
  const columnIndexes = requiredColumns.map((column) => labels.indexOf(column));
  const nameIndex = labels.indexOf("employee name");
  const days = new Map<string, PunchReportDay>();
  const invalidRows: number[] = [];

  for (const [index, row] of rows.slice(headerIndex + 1).entries()) {
    if (!row.some((value) => String(value ?? "").trim())) continue;
    const [employeeCode, day, first, last, hours] = columnIndexes.map((column) => String(row[column] ?? "").trim());
    const date = parseAppDate(day);
    if (!employeeCode || !date) {
      invalidRows.push(headerIndex + index + 2);
      continue;
    }

    const evidence = punchEvidence(first, last, hours);
    const key = JSON.stringify([employeeCode, date]);
    const existing = days.get(key);
    if (!existing) {
      days.set(key, { employeeCode, employeeName: String(row[nameIndex] ?? "").trim(), date, evidence });
    } else if (JSON.stringify(existing.evidence) !== JSON.stringify(evidence)) {
      existing.evidence = { kind: "review", reason: "conflicting rows" };
    }
  }
  return { days: [...days.values()], invalidRows };
}

export function attendanceDays(minutes: number) {
  if (minutes >= 8 * 60) return 1;
  return minutes >= 4 * 60 ? 0.5 : 0;
}
