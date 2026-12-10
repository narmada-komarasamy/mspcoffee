import { validIsoDate } from "./date-format";

export type EmploymentBreak = { leaving: string; rejoining: string | null };
export type EmployeeStatus = "applicant" | "active" | "inactive" | "left";

export function employmentDateInIndia(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${date.year}-${date.month}-${date.day}`;
}

export function effectiveEmploymentStatus(
  status: EmployeeStatus, history: readonly EmploymentBreak[], today: string,
): EmployeeStatus {
  const latest = history.findLast(({ leaving }) => leaving <= today);
  if (!latest) return status;
  return latest.rejoining && latest.rejoining <= today ? "active" : "inactive";
}

export function validateEmploymentHistory(joined: string | null, history: readonly EmploymentBreak[]) {
  if (!history.length) return "";
  if (!validIsoDate(joined)) return "Save the original date of joining before recording a departure.";
  let start = joined;
  for (const [index, period] of history.entries()) {
    if (!validIsoDate(period.leaving) || period.leaving <= start) {
      return "Each leaving date must be after the corresponding joining or rejoining date.";
    }
    if (!period.rejoining) {
      return index === history.length - 1 ? "" : "Enter a rejoining date before adding another departure.";
    }
    if (!validIsoDate(period.rejoining) || period.rejoining <= period.leaving) {
      return "Each rejoining date must be after its leaving date.";
    }
    start = period.rejoining;
  }
  return "";
}

export function employmentStints(joined: string | null, history: readonly EmploymentBreak[], today: string) {
  if (!validIsoDate(joined)) return [];
  const stints = [{ start: joined, end: null as string | null }];
  for (const { leaving, rejoining } of history) {
    stints[stints.length - 1].end = leaving;
    if (rejoining) stints.push({ start: rejoining, end: null });
  }
  const millisecondsPerDay = 86_400_000;
  const tomorrow = Date.parse(today) + millisecondsPerDay;
  return stints.map(({ start, end }) => ({
    start,
    end,
    days: Math.max(0, (Math.min(end ? Date.parse(end) : tomorrow, tomorrow) - Date.parse(start)) / millisecondsPerDay),
  }));
}
