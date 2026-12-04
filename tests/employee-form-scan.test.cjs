/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

function load(path, mocks = {}, runtime = {}) {
  const testModule = { exports: {} };
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function("require", "module", "exports", "process", "fetch", outputText)(
    (name) => mocks[name] ?? require(name), testModule, testModule.exports, runtime.process, runtime.fetch,
  );
  return testModule.exports;
}

const labels = load("src/lib/employee-form-labels.ts");
const scan = load("src/lib/employee-form-scan.ts", {
  "@/lib/employee-form-labels": labels,
  "@/lib/date-format": load("src/lib/date-format.ts"),
});

test("Tamil scan rows map by their labels even when the order changes and PAN is blank", () => {
  const fields = [
    { label: "அலைபேசி எண்", value: "9000000000" },
    { label: "பான் எண் (இருந்தால்)", value: "" },
    { label: "MSP COFFEE (P) LTD.", value: "Printed company address" },
    { label: "முழு பெயர் (ஆதார் அட்டையின்படி)", value: "அருண் செல்வன்" },
    { label: "வயது", value: "32" },
    { label: "தகப்பனார் / கணவர் பெயர்", value: "செல்வன்" },
    { label: "தோட்டத்தின் பெயர்", value: "மாதிரி எஸ்டேட்" },
    { label: "பிறந்த தேதி", value: "21/11/1994" },
    { label: "ஆதார் எண்", value: "9990 0000 0101" },
    { label: "திருமண நிலை", value: "Single" },
    { label: "தற்போதைய முகவரி", value: "மாதிரி முகவரி இரண்டு" },
    { label: "நிரந்தர முகவரி", value: "மாதிரி முகவரி ஒன்று" },
  ];
  const family = [{ name: "மாதவி", relationship: "சகோதரி", age: "30", aadhaar: "" }];

  assert.deepEqual(scan.mapEmployeeFormScan({ fields, family }), {
    fullName: "அருண் செல்வன்",
    parentSpouseName: "செல்வன்",
    estateName: "மாதிரி எஸ்டேட்",
    dob: "1994-11-21",
    age: "32",
    maritalStatus: "Single",
    aadhaar: "9990 0000 0101",
    mobile: "9000000000",
    permAddress: "மாதிரி முகவரி ஒன்று",
    currAddress: "மாதிரி முகவரி இரண்டு",
    family,
  });
});

test("Shifted and conflicting scan values are left for manual review", () => {
  const fields = [
    { label: "Estate Name", value: "MSP COFFEE (P) LTD." },
    { label: "Full name (as per Aadhaar)", value: "மாதிரி எஸ்டேட்" },
    { label: "PAN", value: "9000000000" },
    { label: "Mobile Number", value: "910000000123" },
    { label: "Aadhaar Number", value: "9100 0000 0123" },
    { label: "Current Address", value: "Example one" },
    { label: "Present Address", value: "Example two" },
    { label: "Date of Birth", value: "31/11/1994" },
  ];
  assert.deepEqual(scan.mapEmployeeFormScan({ fields, family: [] }), {
    aadhaar: "9100 0000 0123",
    reviewContactFields: ["pan", "mobile"],
    family: [],
  });
});

test("Tamil PDF parser independently rereads swapped Aadhaar and Mobile and a shifted PAN", async () => {
  let calls = 0;
  const route = load("src/app/api/parse-employee-form/route.ts", {
    "next/server": { NextResponse: Response },
    "@/lib/auth/api": { requireApiUser: async () => ({ user: { id: "test-reader" } }) },
    "@/lib/auth/rate-limit": { checkRateLimit: () => ({}), rateLimitKey: () => "test-reader" },
    "@/lib/employee-form-labels": labels,
    "@/lib/employee-form-scan": scan,
  }, {
    process: { env: { OPENAI_EMPLOYEE_FORM_API_KEY: "test" } },
    fetch: async (_url, request) => {
      const body = JSON.parse(request.body);
      assert.equal(body.input[0].content[0].type, "input_file");
      assert.equal(body.text.format.strict, true);
      calls += 1;
      if (calls === 2) assert.match(body.instructions, /Independently reread only/);
      const text = JSON.stringify({
        fields: calls === 1 ? [
          { label: "முழு பெயர்", value: "மாதிரி விண்ணப்பதாரர்" },
          { label: "ஆதார் எண்", value: "9000000000" },
          { label: "பான் எண்", value: "9000000000" },
          { label: "அலைபேசி எண்", value: "999000000101" },
        ] : [
          { label: "ஆதார் எண்", value: "9990 0000 0101" },
          { label: "பான் எண்", value: "" },
          { label: "அலைபேசி எண்", value: "9000000000" },
        ],
        family: [],
      });
      return Response.json({ status: "completed", output: [{ content: [{ type: "output_text", text }] }] });
    },
  });
  const response = await route.POST(new Request("http://localhost/api/parse-employee-form", {
    method: "POST",
    body: JSON.stringify({ base64: "JVBERg==", mediaType: "application/pdf" }),
  }));
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
  assert.deepEqual(await response.json(), {
    fullName: "மாதிரி விண்ணப்பதாரர்", aadhaar: "9990 0000 0101", mobile: "9000000000", family: [],
  });
});

test("English rows keep valid Aadhaar, Mobile and PAN values in their own fields", () => {
  const fields = [
    { label: "Mobile Number", value: "+91 90000 00000" },
    { label: "PAN (if any)", value: "ABCDE0000F" },
    { label: "Aadhaar Number", value: "9990 0000 0101" },
  ];
  assert.deepEqual(scan.mapEmployeeFormScan({ fields, family: [] }), {
    aadhaar: "9990 0000 0101", pan: "ABCDE0000F", mobile: "+91 90000 00000", family: [],
  });
});

test("A reread may not reuse an already accepted phone number as Aadhaar", () => {
  const original = scan.mapEmployeeFormScan({ fields: [
    { label: "ஆதார் எண்", value: "9000000000" },
    { label: "அலைபேசி எண்", value: "+91 9000000000" },
  ], family: [] });
  const reread = { fields: [
    { label: "ஆதார் எண்", value: "9190 0000 0000" },
  ], family: [] };
  assert.deepEqual(scan.recoverEmployeeScanContacts(original, reread), {
    mobile: "+91 9000000000", family: [], reviewContactFields: ["aadhaar"],
  });
});
