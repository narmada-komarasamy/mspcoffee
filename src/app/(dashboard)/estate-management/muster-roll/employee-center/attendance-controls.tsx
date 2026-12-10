import { useState, type ChangeEvent } from "react";
import { DateInput } from "@/components/ui/date-input";
import { FileUploadButton } from "@/components/ui/file-upload-button";
import { formatDate } from "@/lib/date-format";
import css from "./employee-center.module.css";

export type AttendanceSummary = {
  deviceCode: string;
  canLinkDevice: boolean;
  totals: { start_date: string; records: number; days_worked: number | null; review_count: number }[];
  reviews: { work_date: string; review_reason: string }[];
};

type ImportSummary = { saved: number; futureRows: number; invalidRows: number[]; unmatched: [string, string][] };

export async function attendanceRequest<T>(query = "", options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/employee-attendance${query}`, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Could not complete the attendance request.");
  return data as T;
}

export function AttendanceReportUpload({ disabled, onImported }: { disabled: boolean; onImported: () => void }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Choose the Stanmore Shift wise attendance Excel or CSV file.");
  const [summary, setSummary] = useState<ImportSummary | null>(null);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const report = event.target.files?.[0];
    event.target.value = "";
    if (!report) return;
    setBusy(true);
    setSummary(null);
    setStatus(`Reading ${report.name}…`);
    try {
      const body = new FormData();
      body.append("report", report);
      const result = await attendanceRequest<ImportSummary>("", { method: "POST", body });
      setSummary(result);
      setStatus(`${result.saved} employee-date records saved.`);
      onImported();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not import the attendance report.");
    } finally {
      setBusy(false);
    }
  }

  return <section className={css.employmentHistory} aria-label="Stanmore punch report">
    <FileUploadButton accept=".xlsx,.csv" buttonLabel="Upload Stanmore punch report" statusText={status} disabled={disabled || busy} onChange={(event) => void upload(event)} />
    {summary?.futureRows ? <p>{summary.futureRows} future employee-date records skipped.</p> : null}
    {summary?.invalidRows.length ? <p>Rows skipped because the employee ID or date could not be read: {summary.invalidRows.join(", ")}.</p> : null}
    {summary?.unmatched.length ? <details>
      <summary>{summary.unmatched.length} punch IDs need an employee link</summary>
      <p>Open each matching employee profile, enter the punch-device ID, then upload the report again.</p>
      <ul>{summary.unmatched.map(([code, name]) => <li key={code}>{code}{name ? ` · ${name}` : ""}</li>)}</ul>
    </details> : null}
  </section>;
}

export function AttendanceControls({ employeeId, summary, today, disabled, onChanged }: {
  employeeId: string;
  summary: AttendanceSummary;
  today: string;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [deviceCode, setDeviceCode] = useState(summary.deviceCode);
  const [date, setDate] = useState("");
  const [days, setDays] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function save(method: "PUT" | "PATCH", values: Record<string, unknown>, success: string) {
    setBusy(true);
    setStatus("");
    try {
      await attendanceRequest("", {
        method, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId, ...values }),
      });
      setStatus(success);
      if (method === "PATCH") { setDate(""); setDays(""); setNote(""); }
      onChanged();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save attendance.");
    } finally {
      setBusy(false);
    }
  }

  return <fieldset className={css.employmentEditor} disabled={disabled || busy}>
    <legend>Attendance records</legend>
    {summary.canLinkDevice && <div className={css.employmentActions}>
      <label className={css.field}>Punch-device employee ID<input className={css.input} value={deviceCode} maxLength={64} onChange={(event) => setDeviceCode(event.target.value)} /></label>
      <button type="button" className="msp-action-button msp-action-button--secondary" disabled={!deviceCode.trim() || deviceCode.trim() === summary.deviceCode} onClick={() => void save("PUT", { deviceCode }, "Punch-device ID saved.")}>Save punch-device ID</button>
    </div>}
    {!!summary.reviews.length && <details>
      <summary>Review punch records</summary>
      <ul>{summary.reviews.map(({ work_date, review_reason }) => <li key={work_date}>
        <button type="button" className="msp-action-button msp-action-button--secondary" onClick={() => setDate(work_date)}>{formatDate(work_date)}</button> {review_reason}
      </li>)}</ul>
    </details>}
    <details open={date ? true : undefined}>
      <summary>Record supervisor-approved attendance</summary>
      <div className={`${css.grid} ${css.cols3}`}>
        <label className={css.field}>Work date<DateInput className={css.input} aria-label="Work date" max={today} value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label className={css.field}>Days worked<select className={css.input} value={days} onChange={(event) => setDays(event.target.value)}>
          <option value="">Choose day count</option><option value="1">1 day</option><option value="0.5">0.5 day</option><option value="0">0 days</option>
        </select></label>
        <label className={css.field}>Reason for correction<input className={css.input} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} /></label>
      </div>
      <button type="button" className="msp-action-button" disabled={!date || !days || !note.trim()} onClick={() => void save("PATCH", { date, days: Number(days), note }, "Approved attendance saved.")}>Save approved attendance</button>
    </details>
    {status && <p role="status">{status}</p>}
  </fieldset>;
}
