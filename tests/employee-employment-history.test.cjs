const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(name, dependencies = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(`src/lib/${name}.ts`, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function('require', 'module', 'exports', outputText)(
    (dependency) => dependencies[dependency] ?? require(dependency), module, module.exports,
  );
  return module.exports;
}

const { effectiveEmploymentStatus, employmentDateInIndia, employmentStints, validateEmploymentHistory } =
  load('employee-employment-history', { './date-format': load('date-format') });
const { attendanceDays, parseEmployeePunchReport } =
  load('employee-punch-report', { './date-format': load('date-format') });

const joined = '2021-01-01';
const history = [
  { leaving: '2021-01-11', rejoining: '2024-02-01' },
  { leaving: '2024-02-06', rejoining: '2026-12-01' },
  { leaving: '2026-12-15', rejoining: null },
];

test('employment status changes on the India calendar dates of leaving and rejoining', () => {
  assert.equal(employmentDateInIndia(new Date('2026-12-14T18:29:59Z')), '2026-12-14');
  assert.equal(employmentDateInIndia(new Date('2026-12-14T18:30:00Z')), '2026-12-15');
  assert.equal(effectiveEmploymentStatus('active', history, '2021-01-10'), 'active');
  assert.equal(effectiveEmploymentStatus('active', history, '2021-01-11'), 'inactive');
  assert.equal(effectiveEmploymentStatus('inactive', history, '2024-02-01'), 'active');
  assert.equal(effectiveEmploymentStatus('active', history, '2024-02-06'), 'inactive');
  assert.equal(effectiveEmploymentStatus('left', history, '2026-12-14'), 'active');
  assert.equal(effectiveEmploymentStatus('active', history, '2026-12-15'), 'inactive');
  assert.equal(effectiveEmploymentStatus('applicant', [], '2026-12-15'), 'applicant');
});

test('calendar totals include the start and today and exclude leaving dates and breaks', () => {
  assert.deepEqual(employmentStints(joined, history, '2026-12-10').map(({ days }) => days), [10, 5, 10]);
  assert.deepEqual(employmentStints(joined, history, '2024-02-06').map(({ days }) => days), [10, 5, 0]);
  assert.deepEqual(employmentStints(null, [], '2026-12-10'), []);
});

test('employment history rejects incomplete and overlapping stints', () => {
  assert.equal(validateEmploymentHistory(joined, history), '');
  assert.match(validateEmploymentHistory(null, history), /original date of joining/);
  assert.match(validateEmploymentHistory(joined, [history[2], history[0]]), /before adding another departure/);
  assert.match(validateEmploymentHistory(joined, [history[0], { leaving: '2024-01-31', rejoining: null }]), /leaving date/);
  assert.match(validateEmploymentHistory(joined, [{ leaving: '2026-12-10', rejoining: '2026-12-10' }]), /rejoining date/);
});

test('shift-wise punch CSV preserves device IDs and routes missing, invalid and conflicting punches', () => {
  const report = [
    '\uFEFFShift wise attendance',
    'Employee ID,Employee Name,Department,Designation,Date,Day,Shift,From,To,Break From,Break To,First Punch,Last Punch,Total Working Hours,Total Break Hours',
    '00027,"Worker, Sample",Stanmore Estate,Worker,01-12-2026,Tuesday,Morning Shift,07:30 AM,04:30 PM,-,-,07:30 AM,05:01 PM,9h 30m,-',
    '00027,"Worker, Sample",Stanmore Estate,Worker,01-12-2026,Tuesday,Morning Shift,07:30 AM,04:30 PM,-,-,07:30 AM,05:01 PM,9h 30m,-',
    '00027,Worker,Stanmore Estate,Worker,02-12-2026,Wednesday,Morning Shift,07:30 AM,04:30 PM,-,-,07:34 AM,07:34 AM,0h,-',
    '00027,Worker,Stanmore Estate,Worker,03-12-2026,Thursday,Morning Shift,07:30 AM,04:30 PM,-,-,-,-,-,-',
    '00027,Worker,Stanmore Estate,Worker,04-12-2026,Friday,Morning Shift,07:30 AM,04:30 PM,-,-,07:30 AM,12:30 PM,5h,-',
    '00027,Worker,Stanmore Estate,Worker,04-12-2026,Friday,Morning Shift,07:30 AM,04:30 PM,-,-,07:30 AM,04:30 PM,9h,-',
    '00027,Worker,Stanmore Estate,Worker,99-12-2026,Friday,Morning Shift,07:30 AM,04:30 PM,-,-,-,-,-,-',
  ].join('\n');
  const parsed = parseEmployeePunchReport(report);
  assert.deepEqual(parsed.invalidRows, [9]);
  assert.deepEqual(parsed.days[0], {
    employeeCode: '00027', employeeName: 'Worker, Sample', date: '2026-12-01', evidence: { kind: 'complete', minutes: 570 },
  });
  assert.deepEqual(parsed.days.slice(1).map(({ evidence }) => evidence), [
    { kind: 'review', reason: 'incomplete punches' },
    { kind: 'no-punches' },
    { kind: 'review', reason: 'conflicting rows' },
  ]);
});

test('attendance starts at half a day at 4 hours and a full day at 8 hours', () => {
  assert.deepEqual([0, 239, 240, 479, 480, 600].map(attendanceDays), [0, 0, 0.5, 0.5, 1, 1]);
});

test('reads the named shift attendance sheet from the original Excel workbook', () => {
  const { utils, write } = require('xlsx');
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['Report notes']]), 'Notes');
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([
    ['Employee ID', 'Date', 'First Punch', 'Last Punch', 'Total Working Hours'],
    ['00027', '01-12-2026', '07:30 AM', '04:00 PM', '8h 30m'],
  ]), 'Shift wise attendance');
  const report = parseEmployeePunchReport(write(workbook, { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(report.invalidRows, []);
  assert.deepEqual(report.days.map(({ employeeCode, date, evidence }) => ({ employeeCode, date, evidence })), [
    { employeeCode: '00027', date: '2026-12-01', evidence: { kind: 'complete', minutes: 510 } },
  ]);
});
