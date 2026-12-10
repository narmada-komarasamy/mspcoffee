import type { Ref } from "react";
import { formatDate } from "@/lib/date-format";
import { employeeFormLabels } from "@/lib/employee-form-labels";
import type { employmentStints } from "@/lib/employee-employment-history";
import type { AttendanceSummary } from "./attendance-controls";
import css from "./employee-profile-print.module.css";

type Field = keyof typeof employeeFormLabels;

export type PrintableEmployment = {
  periods: ReturnType<typeof employmentStints>;
  attendance: AttendanceSummary["totals"] | null;
  today: string;
};

type Props = {
  form: Record<Field, string>;
  family: { id: number; name: string; relationship: string; age: string; aadhaar: string }[];
  photo: string;
  logo: string;
  companyAddress: string;
  sheetRef: Ref<HTMLElement>;
  employment: PrintableEmployment;
};

const personalFields: Field[] = [
  "estateName", "parentSpouseName", "dob", "age", "gender", "maritalStatus",
  "aadhaar", "pan", "mobile", "altContact", "reference",
];
const employmentFields: Field[] = [
  "empId", "doj", "jobRole", "section", "wage", "payMode",
  "bankAcc", "ifsc", "experience", "education", "epf", "esi",
];
const otherFields: Field[] = ["emName", "emNumber", "bloodGroup", "nomineeName", "nomineeRel", "medical"];
const signatureFields: Field[] = ["empSigDate", "hrSigDate", "mdSigDate"];
const dateFields = new Set<Field>(["dob", "doj"]);

const labels: Partial<Record<Field, [string, string]>> = {
  pan: ["PAN (if any)", "பான் எண் (இருந்தால்)"],
  mobile: ["Mobile Number", "அலைபேசி எண்"],
  experience: ["Previous Experience (Years)", "முன் அனுபவம் (ஆண்டுகள்)"],
  esi: ["ESI Number (if applicable)", "ESI எண் (இருந்தால்)"],
  nomineeName: ["Nominee Name (for benefits)", "வாரிசுதாரர் பெயர்"],
  nomineeRel: ["Relation", "உறவுமுறை"],
};

const optionLabels: Partial<Record<Field, Record<string, string>>> = {
  gender: { M: "Male / ஆண்", F: "Female / பெண்", Other: "Other / மற்றவை" },
  payMode: { Cash: "Cash / ரொக்கம்", Bank: "Bank / வங்கி" },
};

function BilingualLabel({ en, ta }: { en: string; ta: string }) {
  return <>{en}{" "}<span lang="ta">{ta}</span></>;
}

function Label({ field }: { field: Field }) {
  const [en, ta] = labels[field] ?? employeeFormLabels[field];
  return <BilingualLabel en={en} ta={ta} />;
}

export function EmployeeProfilePrint({ form, family, photo, logo, companyAddress, sheetRef, employment }: Props) {
  const familyRows = family.filter(({ name, relationship, age, aadhaar }) =>
    [name, relationship, age, aadhaar].some((value) => value.trim())
  );
  const attendanceByStart = new Map(employment.attendance?.map((record) => [record.start_date, record]));
  const recordedDays = employment.periods.flatMap(({ start }) => {
    const days = attendanceByStart.get(start)?.days_worked;
    return days == null ? [] : [Number(days)];
  });
  const missingAttendance = employment.attendance === null ? "Unavailable" : "No attendance records";

  const field = (key: Field) => {
    const value = form[key];
    const options = optionLabels[key];
    const option = options && Object.hasOwn(options, value) ? options[value] : value;
    const display = dateFields.has(key) ? formatDate(value) : option;
    return (
      <div key={key} className={key === "medical" ? css.fullWidth : undefined}>
        <dt><Label field={key} /></dt>
        <dd>{display.trim() || "—"}</dd>
      </div>
    );
  };

  return (
    <article className={css.sheet} ref={sheetRef} aria-label="Employee profile">
      <header className={css.header}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={css.logo} src={logo} alt="MSP Coffee logo" />
        <div className={css.heading}>
          <strong>MSP Coffee (P) Ltd.</strong>
          <p>{companyAddress}</p>
          <h1><BilingualLabel en="Employee Profile" ta="பணியாளர் விவரங்கள்" /></h1>
          <p className={css.employeeName}>{form.fullName}</p>
        </div>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={css.photo} src={photo} alt="Employee photo" />
        )}
      </header>

      <section>
        <h2><BilingualLabel en="Personal Details" ta="தனிப்பட்ட விவரங்கள்" /></h2>
        <dl className={css.fields}>{personalFields.map(field)}</dl>
        <dl className={css.addresses}>{field("permAddress")}{field("currAddress")}</dl>
      </section>

      <section>
        <h2><BilingualLabel en="Family Members’ Details" ta="குடும்ப உறுப்பினர்களின் விவரங்கள்" /></h2>
        <table>
          <thead>
            <tr>
              <th scope="col"><BilingualLabel en="No." ta="வ.எண்" /></th>
              <th scope="col"><BilingualLabel en="Name" ta="பெயர்" /></th>
              <th scope="col"><BilingualLabel en="Relationship" ta="உறவுமுறை" /></th>
              <th scope="col"><BilingualLabel en="Age" ta="வயது" /></th>
              <th scope="col"><Label field="aadhaar" /></th>
            </tr>
          </thead>
          <tbody>
            {familyRows.map((row, index) => (
              <tr key={row.id}>
                <td>{index + 1}</td>
                <td>{row.name}</td>
                <td>{row.relationship}</td>
                <td>{row.age}</td>
                <td>{row.aadhaar}</td>
              </tr>
            ))}
            {!familyRows.length && <tr><td colSpan={5}>—</td></tr>}
          </tbody>
        </table>
      </section>

      <section>
        <h2><BilingualLabel en="Employment Details" ta="பணி விவரங்கள்" /></h2>
        <dl className={css.fields}>{employmentFields.map(field)}</dl>
      </section>

      <section>
        <h2><BilingualLabel en="Employment History" ta="பணி வரலாறு" /></h2>
        <table className={css.employmentPeriods}>
          <thead>
            <tr>
              <th scope="col"><BilingualLabel en="Date of Joining / Rejoining" ta="பணியில் சேர்ந்த / மீண்டும் சேர்ந்த தேதி" /></th>
              <th scope="col"><BilingualLabel en="Date of Leaving" ta="பணியிலிருந்து விலகிய தேதி" /></th>
              <th scope="col"><BilingualLabel en="Days Worked" ta="வேலை செய்த நாட்கள்" /></th>
            </tr>
          </thead>
          <tbody>
            {employment.periods.map(({ start, end, days }) => {
              const attendance = attendanceByStart.get(start);
              const worked = attendance?.days_worked ?? (days === 0 || attendance?.records ? "—" : missingAttendance);
              return <tr key={start}>
                <td>{formatDate(start)}</td>
                <td>{formatDate(end)}</td>
                <td>{worked}{!!attendance?.review_count && <small> · {attendance.review_count} pending review</small>}</td>
              </tr>;
            })}
            {!employment.periods.length && <tr><td colSpan={3}>No employment dates recorded</td></tr>}
          </tbody>
          {!!recordedDays.length && <tfoot><tr>
            <th colSpan={2} scope="row">Recorded total through {formatDate(employment.today)}</th>
            <td>{recordedDays.reduce((sum, days) => sum + days, 0)}</td>
          </tr></tfoot>}
        </table>
      </section>

      <section>
        <h2><BilingualLabel en="Other Information" ta="இதர தகவல்கள்" /></h2>
        <dl className={css.fields}>{otherFields.map(field)}</dl>
      </section>

      <section className={css.signoff}>
        <p>I hereby declare that the above information is true to the best of my knowledge.</p>
        <p lang="ta">மேலே குறிப்பிட்டுள்ள விவரங்கள் அனைத்தும் எனது அறிவுக்கு எட்டியவரை உண்மை என்று இதன் மூலம் உறுதிப்படுத்துகிறேன்.</p>
        <div className={css.fields}>
          {signatureFields.map((key) => (
            <div key={key} className={css.signature}>
              <strong><Label field={key} /></strong>
              <p><BilingualLabel en="Date" ta="தேதி" /> {formatDate(form[key], "____________")}</p>
            </div>
          ))}
        </div>
      </section>
    </article>
  );
}
