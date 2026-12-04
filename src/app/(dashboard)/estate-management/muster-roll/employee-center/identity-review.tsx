import { useState } from "react";
import { signedStorageUrl } from "@/lib/storage/urls";
import css from "./employee-center.module.css";

export const mergeFields = {
  full_name: "Full name",
  estate_name: "Estate / transfer",
  parent_spouse_name: "Father’s / husband’s name",
  mobile_number: "Mobile number",
  permanent_address: "Permanent address",
  current_address: "Current address",
  job_role: "Job role",
  section_division: "Section / division",
};

type MergeField = keyof typeof mergeFields;
export type IdentityValues = Partial<Record<MergeField, string | null>>;

export type AadhaarMatch = {
  id: string;
  full_name: string;
  employee_code: string | null;
  estate_name: string;
  status: string;
  last_four: string;
  group_id?: string;
};

type ReviewRequest = {
  id: string;
  target_id: string;
  draft: IdentityValues;
  file_name: string | null;
  file_path: string | null;
};

export function normalizeAadhaar(value: string) {
  return value.replace(/[\s-]/g, "");
}

export async function employeeIdentityRequest<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch("/api/employee-identity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Error("Your session has expired. Sign in again to use the Aadhaar check.");
  if (!response.ok) throw new Error(data?.error ?? "Could not complete the Aadhaar check or review.");
  return data;
}

export function AadhaarDuplicateWarning({
  matches, busy, draft, employees, onRequest, onDismiss,
}: {
  matches: AadhaarMatch[];
  busy: boolean;
  draft: IdentityValues;
  employees: (IdentityValues & { id: string })[];
  onRequest: (match: AadhaarMatch) => Promise<void>;
  onDismiss: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className={css.identityPanel} aria-label="Duplicate Aadhaar">
      <div role="alert">
        <h2>This Aadhaar is already in the employee registry</h2>
        <p>Your draft is still open. Check the match or send it to HR for review.</p>
      </div>
      {matches.map((match) => (
        <p key={match.id}><strong>{match.full_name}</strong> · {match.employee_code || "No employee number"} · {match.estate_name} · {match.status} · Aadhaar ending {match.last_four}</p>
      ))}
      <div className={css.reviewActions}>
        <button type="button" className="msp-action-button msp-action-button--secondary" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>Investigate further</button>
        <button type="button" className="msp-action-button msp-action-button--secondary"
          disabled={busy} onClick={onDismiss}>Return to draft</button>
      </div>
      {expanded && matches.map((match) => {
        const existing = employees.find((employee) => employee.id === match.id);
        return (
          <div key={match.id} className={css.identityCard}>
            <h3>{match.full_name} · {match.employee_code || "No employee number"}</h3>
            <div className={css.identityCompare}>
              <table>
                <thead><tr><th>Field</th><th>Existing record</th><th>Your draft</th></tr></thead>
                <tbody>{(Object.keys(mergeFields) as MergeField[]).map((key) => (
                  <tr key={key}><th scope="row">{mergeFields[key]}</th>
                    <td>{existing?.[key] || "—"}</td><td>{draft[key] || "—"}</td></tr>
                ))}</tbody>
              </table>
            </div>
            <button type="button" className="msp-action-button" disabled={busy}
              onClick={() => void onRequest(match)}>Send match to HR for merge review</button>
          </div>
        );
      })}
    </section>
  );
}

function PendingReview({ request, original, busy, onResolve }: {
  request: ReviewRequest;
  original: (IdentityValues & { employee_code: string | null }) | undefined;
  busy: boolean;
  onResolve: (id: string, fields: MergeField[], dismiss: boolean) => Promise<void>;
}) {
  const [chosen, setChosen] = useState<MergeField[]>([]);
  const changes = (Object.keys(mergeFields) as MergeField[])
    .filter((key) => request.draft[key] && request.draft[key] !== original?.[key]);
  return (
    <article className={css.identityCard}>
      <h3>{original?.full_name ?? "Existing employee"} · {original?.employee_code || "No employee number"}</h3>
      {changes.length > 0 && <div className={css.identityCompare}>
        <table>
          <thead><tr><th>Apply</th><th>Field</th><th>Existing record</th><th>New draft</th></tr></thead>
          <tbody>{changes.map((key) => (
            <tr key={key}>
              <td><input type="checkbox" aria-label={`Apply ${mergeFields[key]}`} disabled={busy}
                checked={chosen.includes(key)} onChange={(event) => setChosen(event.target.checked
                  ? [...chosen, key] : chosen.filter((field) => field !== key))} /></td>
              <th scope="row">{mergeFields[key]}</th><td>{original?.[key] || "—"}</td><td>{request.draft[key]}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {request.file_path && <a className={css.uploadedFormLink} target="_blank" rel="noreferrer"
        href={signedStorageUrl("employee-center", request.file_path)}>{request.file_name || "View submitted form"}</a>}
      <div className={css.reviewActions}>
        <button type="button" className="msp-action-button" disabled={busy || !original || (!chosen.length && !request.file_path)}
          onClick={() => void onResolve(request.id, chosen, false)}>Merge into existing employee</button>
        <button type="button" className="msp-action-button msp-action-button--secondary" disabled={busy}
          onClick={() => void onResolve(request.id, [], true)}>Dismiss request</button>
      </div>
    </article>
  );
}

function SavedDuplicates({ records, busy, onMerge }: {
  records: AadhaarMatch[];
  busy: boolean;
  onMerge: (original: string, duplicate: string, transfer: boolean) => Promise<void>;
}) {
  const [original, setOriginal] = useState("");
  const [duplicate, setDuplicate] = useState("");
  const [transfer, setTransfer] = useState(false);
  const describe = (record: AadhaarMatch) => `${record.full_name} · ${record.employee_code || "No employee number"} · ${record.estate_name} · ${record.status}`;
  const originalRecord = records.find((record) => record.id === original);
  const duplicateRecord = records.find((record) => record.id === duplicate);
  const canTransfer = Boolean(originalRecord && duplicateRecord && originalRecord.estate_name !== duplicateRecord.estate_name);
  return (
    <fieldset className={css.identityCard} disabled={busy}>
      <legend>Aadhaar ending {records[0]?.last_four}</legend>
      <div className={css.identitySelectors}>
        <label>Original employee number to keep
          <select className={css.select} value={original} onChange={(event) => {
            setOriginal(event.target.value); setDuplicate(""); setTransfer(false);
          }}>
            <option value="">Choose original record</option>
            {records.map((record) => <option value={record.id} key={record.id}>{describe(record)}</option>)}
          </select>
        </label>
        <label>Duplicate record to merge
          <select className={css.select} value={duplicate} disabled={!original}
            onChange={(event) => { setDuplicate(event.target.value); setTransfer(false); }}>
            <option value="">Choose duplicate record</option>
            {records.filter((record) => record.id !== original).map((record) =>
              <option value={record.id} key={record.id}>{describe(record)}</option>)}
          </select>
        </label>
      </div>
      {canTransfer && <label className={css.reviewCheck}>
        <input type="checkbox" checked={transfer} onChange={(event) => setTransfer(event.target.checked)} />
        Transfer the original employee record to {duplicateRecord?.estate_name}
      </label>}
      <button type="button" className="msp-action-button" disabled={!original || !duplicate}
        onClick={() => {
          if (window.confirm(`Merge the selected duplicate into ${originalRecord?.employee_code || originalRecord?.full_name}? The original employee number is kept.`)) {
            void onMerge(original, duplicate, canTransfer && transfer);
          }
        }}>Merge saved records</button>
    </fieldset>
  );
}

export function HrIdentityReviews({ employees, onRecordsChanged }: {
  employees: (IdentityValues & { id: string; employee_code: string | null })[];
  onRecordsChanged: () => Promise<void>;
}) {
  const [requests, setRequests] = useState<ReviewRequest[]>([]);
  const [duplicates, setDuplicates] = useState<AadhaarMatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = async () => {
    const { requests, duplicates } = await employeeIdentityRequest<{
      requests: ReviewRequest[];
      duplicates: AadhaarMatch[];
    }>("list");
    setRequests(requests);
    setDuplicates(duplicates);
    setLoaded(true);
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not complete the identity review."); }
    finally { setBusy(false); }
  };
  const resolve = (id: string, fields: MergeField[], dismiss: boolean) => run(async () => {
    await employeeIdentityRequest("resolve", {
      p_request: id, p_fields: fields, p_dismiss: dismiss,
    });
    await onRecordsChanged();
    await refresh();
    setMessage(dismiss ? "Request dismissed." : "Draft merged into the original employee record.");
  });
  const merge = (original: string, duplicate: string, transfer: boolean) => run(async () => {
    await employeeIdentityRequest("merge", {
      p_request: crypto.randomUUID(), p_original: original, p_duplicate: duplicate, p_transfer: transfer,
    });
    await onRecordsChanged();
    await refresh();
    setMessage("Records merged. The original employee number was kept.");
  });

  const groups = new Map<string, AadhaarMatch[]>();
  for (const record of duplicates) {
    if (record.group_id) groups.set(record.group_id, [...(groups.get(record.group_id) ?? []), record]);
  }
  return (
    <details className={css.identityPanel} onToggle={(event) => {
      if (event.currentTarget.open && !loaded && !busy) void run(refresh);
    }}>
      <summary>HR Aadhaar reviews</summary>
      <p role="status">{busy ? "Working…" : message}</p>
      {loaded && <>
        <h2>Staff requests</h2>
        {requests.length ? requests.map((request) => <PendingReview key={request.id} request={request}
          original={employees.find((employee) => employee.id === request.target_id)} busy={busy} onResolve={resolve} />)
          : <p>No pending requests.</p>}
        <h2>Duplicate records already saved</h2>
        {groups.size ? [...groups.entries()].map(([key, records]) => <SavedDuplicates key={key} records={records}
          busy={busy} onMerge={merge} />) : <p>No duplicate records found.</p>}
      </>}
      <button className="msp-action-button msp-action-button--secondary" type="button"
        disabled={busy} onClick={() => void run(refresh)}>Refresh reviews</button>
    </details>
  );
}
