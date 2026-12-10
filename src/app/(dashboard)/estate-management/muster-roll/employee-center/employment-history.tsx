import { useEffect, useRef, useState } from "react";
import { DateInput } from "@/components/ui/date-input";
import { formatDate } from "@/lib/date-format";
import { employmentStints, validateEmploymentHistory, type EmploymentBreak } from "@/lib/employee-employment-history";
import { supabase } from "@/lib/supabase";
import { AttendanceControls, attendanceRequest, type AttendanceSummary } from "./attendance-controls";
import css from "./employee-center.module.css";

type Props = {
  employeeId: string;
  joined: string | null;
  history: EmploymentBreak[];
  today: string;
  disabled: boolean;
  attendanceImportVersion: number;
  onSaved: (history: EmploymentBreak[]) => void;
};

export function EmploymentHistory({ employeeId, joined, history, today, disabled, attendanceImportVersion, onSaved }: Props) {
  const [draft, setDraft] = useState<EmploymentBreak[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [attendanceError, setAttendanceError] = useState("");
  const [attendanceVersion, setAttendanceVersion] = useState(0);
  const editor = useRef<HTMLFieldSetElement>(null);
  const stints = employmentStints(joined, history, today);
  const latest = history.at(-1);
  const totalsByStart = new Map(summary?.totals.map((period) => [period.start_date, period]));
  const workedTotals = summary?.totals.filter((period) => period.days_worked !== null) ?? [];
  const totalWorked = workedTotals.length ? workedTotals.reduce((total, period) => total + Number(period.days_worked), 0) : null;
  const missingAttendance = summary && stints.some((stint) => stint.days > 0 && !totalsByStart.get(stint.start)?.records);

  useEffect(() => {
    const controller = new AbortController();
    attendanceRequest<AttendanceSummary>(`?employee=${encodeURIComponent(employeeId)}`, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setSummary(data);
      setAttendanceError("");
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setSummary(null);
      setAttendanceError(error.message);
    });
    return () => controller.abort();
  }, [employeeId, joined, history, today, attendanceVersion, attendanceImportVersion]);

  function changeDate(index: number, field: keyof EmploymentBreak, value: string) {
    setDraft((current) => current?.map((period, row) => {
      if (row !== index) return period;
      return field === "leaving" ? { ...period, leaving: value } : { ...period, rejoining: value || null };
    }) ?? null);
  }

  function addDeparture() {
    setMessage("");
    setDraft([...(draft ?? history), { leaving: "", rejoining: null }]);
  }

  async function saveHistory() {
    if (!draft || !Array.from(editor.current?.querySelectorAll("input") ?? []).every((input) => input.reportValidity())) return;
    const invalid = validateEmploymentHistory(joined, draft);
    if (invalid) {
      setMessage(invalid);
      return;
    }

    setSaving(true);
    const { data, error } = await supabase.from("estate_employees")
      .update({ employment_breaks: draft })
      .eq("id", employeeId)
      .is("merged_into", null)
      .eq("employment_breaks", JSON.stringify(history))
      .select("id")
      .maybeSingle();
    setSaving(false);
    if (error || !data) {
      setMessage(error?.message ?? "The record changed since it was opened. Reopen the employee and try again.");
      return;
    }
    onSaved(draft);
    setDraft(null);
    setMessage("Employment dates saved.");
  }

  return (
    <div className={css.employmentHistory}>
      <dl className={`${css.grid} ${css.cols3}`}>
        <div><dt>Date of Leaving <span lang="ta">பணியிலிருந்து விலகிய தேதி</span></dt><dd>{formatDate(latest?.leaving)}</dd></div>
        <div><dt>Date of Rejoining <span lang="ta">மீண்டும் பணியில் சேர்ந்த தேதி</span></dt><dd>{formatDate(latest?.rejoining)}</dd></div>
      </dl>
      <h3>Employment &amp; Days Worked <span lang="ta">பணி வரலாறு மற்றும் வேலை நாட்கள்</span></h3>
      {stints.length > 0 ? (
        <div className={css.employmentTableWrap}>
          <table className={css.employmentTable}>
            <thead><tr><th>Joined or rejoined</th><th>Left</th><th>Days employed</th><th>Days worked</th></tr></thead>
            <tbody>{stints.map(({ start, end, days }) => {
              const attendance = totalsByStart.get(start);
              return <tr key={start}>
                <td>{formatDate(start)}</td><td>{formatDate(end)}</td><td>{days}</td>
                <td>{summary && !attendance?.records && days > 0 ? "No attendance records" : attendance?.days_worked ?? "—"}
                  {!!attendance?.review_count && <small> · {attendance.review_count} pending review</small>}
                </td>
              </tr>;
            })}</tbody>
            <tfoot><tr><th colSpan={2}>Total through {formatDate(today)}</th><td>{stints.reduce((total, stint) => total + stint.days, 0)}</td><td>{totalWorked ?? "—"}{totalWorked !== null && missingAttendance ? " · some periods have no records" : ""}</td></tr></tfoot>
          </table>
        </div>
      ) : <p>Save the date of joining to start the employment history.</p>}

      {draft ? (
        <fieldset ref={editor} className={css.employmentEditor} disabled={disabled || saving}>
          <legend>Edit employment dates</legend>
          {draft.map((period, index) => (
            <div className={`${css.grid} ${css.cols3}`} key={index}>
              <label className={css.field}>Date of Leaving <DateInput className={css.input} aria-label={`Date of leaving ${index + 1}`} value={period.leaving} onChange={(event) => changeDate(index, "leaving", event.target.value)} required /></label>
              <label className={css.field}>Date of Rejoining <DateInput className={css.input} aria-label={`Date of rejoining ${index + 1}`} value={period.rejoining ?? ""} onChange={(event) => changeDate(index, "rejoining", event.target.value)} /></label>
            </div>
          ))}
          <div className={css.employmentActions}>
            <button type="button" className="msp-action-button" onClick={() => void saveHistory()}>{saving ? "Saving…" : "Save employment dates"}</button>
            <button type="button" className="msp-action-button msp-action-button--secondary" onClick={addDeparture} disabled={!draft.at(-1)?.rejoining}>Add another departure</button>
            <button type="button" className="msp-action-button msp-action-button--secondary" onClick={() => { setDraft(null); setMessage(""); }}>Cancel</button>
          </div>
        </fieldset>
      ) : (
        <div className={css.employmentActions}>
          {history.length > 0 && <button type="button" className="msp-action-button msp-action-button--secondary" disabled={disabled} onClick={() => { setDraft(history); setMessage(""); }}>Edit employment dates</button>}
          <button type="button" className="msp-action-button msp-action-button--secondary" disabled={disabled || !joined || Boolean(latest && !latest.rejoining)} onClick={addDeparture}>Record departure</button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {attendanceError && <p role="status">{attendanceError}</p>}
      {summary && <AttendanceControls employeeId={employeeId} summary={summary} today={today} disabled={disabled} onChanged={() => setAttendanceVersion((current) => current + 1)} />}
    </div>
  );
}
