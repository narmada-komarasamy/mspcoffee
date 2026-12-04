import { parseAppDate } from "@/lib/date-format";
import { employeeFormLabels } from "@/lib/employee-form-labels";

type Field = keyof typeof employeeFormLabels;

function labelKey(label: string) {
  return label.normalize("NFC").toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

const fieldsByLabel = new Map<string, Field>();
for (const field of Object.keys(employeeFormLabels) as Field[]) {
  for (const label of employeeFormLabels[field]) fieldsByLabel.set(labelKey(label), field);
}

function clean(value: unknown) {
  return typeof value === "string" && !/^\s*[-–—_]+\s*$/.test(value) ? value.trim() : "";
}

function aadhaar(value: string) {
  return /^\d{12}$/.test(value.replace(/[\s-]/g, "")) ? value : "";
}

function phone(value: string) {
  return /^(?:(?:\+?91|0))?\d{10}$/.test(value.replace(/[\s().-]/g, "")) ? value : "";
}

function personName(value: string) {
  return /\p{L}/u.test(value) && !/\bestate\b|எஸ்டேட்|எஸ்டேட்டு|தோட்டம்|\bmsp\s+coffee\b/iu.test(value) ? value : "";
}

function fieldValue(field: Field, value: string) {
  switch (field) {
    case "fullName":
    case "parentSpouseName":
      return personName(value);
    case "estateName":
      return /\bmsp\s+coffee\b/iu.test(value) ? "" : value;
    case "aadhaar":
      return aadhaar(value);
    case "pan":
      return /^[A-Z]{5}\d{4}[A-Z]$/i.test(value) ? value.toUpperCase() : "";
    case "mobile":
    case "altContact":
    case "emNumber":
      return phone(value);
    case "dob":
    case "doj":
    case "empSigDate":
    case "hrSigDate":
    case "mdSigDate":
      return parseAppDate(value);
    case "age":
      return /^\d{1,3}$/.test(value) ? value : "";
    case "gender":
      return ["M", "F", "Other"].find((option) => option === value) ?? "";
    case "maritalStatus":
      return ["Single", "Married", "Widowed", "Divorced"].find((option) => option === value) ?? "";
    case "payMode":
      return ["Cash", "Bank"].find((option) => option === value) ?? "";
    case "ifsc":
      return /^[A-Z]{4}0[A-Z0-9]{6}$/i.test(value) ? value.toUpperCase() : "";
    case "bloodGroup":
      return /^(A|B|AB|O)[+-]$/i.test(value) ? value.toUpperCase() : "";
    default:
      return value;
  }
}

type Scan = {
  fields: { label: string; value: string }[];
  family: { name: string; relationship: string; age: string; aadhaar: string }[];
};

export function mapEmployeeFormScan(scan: Scan) {
  const fields: Partial<Record<Field, string>> = {};
  const ambiguous = new Set<Field>();
  for (const row of scan.fields) {
    const field = fieldsByLabel.get(labelKey(clean(row?.label)));
    if (!field || ambiguous.has(field)) continue;
    const value = fieldValue(field, clean(row.value));
    if (!value) continue;
    if (fields[field] && fields[field] !== value) {
      delete fields[field];
      ambiguous.add(field);
    } else {
      fields[field] = value;
    }
  }
  if (fields.fullName && fields.estateName && labelKey(fields.fullName) === labelKey(fields.estateName)) {
    delete fields.fullName;
  }
  if (fields.aadhaar) {
    // A 12-digit value starting with 91 could pass both the Aadhaar and phone checks.
    const digits = fields.aadhaar.replace(/\D/g, "");
    for (const field of ["mobile", "altContact", "emNumber"] as const) {
      if (fields[field]?.replace(/\D/g, "") === digits) delete fields[field];
    }
  }

  const family = scan.family.map((row) => ({
    name: personName(clean(row?.name)),
    relationship: clean(row?.relationship),
    age: fieldValue("age", clean(row?.age)),
    aadhaar: aadhaar(clean(row?.aadhaar)),
  })).filter((row) => Object.values(row).some(Boolean));

  return { ...fields, family };
}
