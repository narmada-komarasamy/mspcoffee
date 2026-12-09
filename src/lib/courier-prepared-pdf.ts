import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { billingEntity } from '@/lib/courier-billing-entity';
import type { CourierBill } from '@/lib/courier-reconciliation';
import { formatDate } from '@/lib/date-format';

const charges = [
  ['fuel', 'Fuel'], ['cgst', 'CGST'], ['sgst', 'SGST'], ['igst', 'IGST'],
  ['other', 'Other'], ['rounding', 'Round-off'],
] as const;

const summaryColumns = [
  ['Billing entity', 113], ['Packages', 48], ['Freight', 51],
  ...charges.map(([, label]) => [label, 42] as const), ['Amount due', 75],
] as const;
const packageColumns = [
  ['Consignment / AWB', 179], ['Dispatch date', 105], ['Freight', 85],
  ['Shared charges', 85], ['Package total', 85],
] as const;

const width = 595.28, height = 841.89, left = 28, tableWidth = 539;
const green = rgb(.15, .34, .19), ink = rgb(.15, .20, .16);
const muted = rgb(.43, .43, .38), border = rgb(.85, .82, .74);
const cream = rgb(1, .992, .969), shade = rgb(.97, .96, .92);
const band = rgb(.91, .93, .86);

const amount = (value: number | null) => value === null ? 'Pending' :
  value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function preparedCourierBillPdf(
  invoice: CourierBill, senders: ReadonlyMap<string, string>, draft: boolean, logo: Uint8Array,
) {
  const groups = new Map<string, CourierBill['lines']>();
  for (const item of invoice.lines) {
    const entity = billingEntity(senders.get(item.id));
    const items = groups.get(entity) ?? [];
    items.push(item);
    groups.set(entity, items);
  }
  const count = invoice.lines.length;
  let allocated = 0;
  const allocations = [...groups].map(([entity, items]) => {
    const extras = charges.map(([key]) => {
      const cents = Math.round((invoice[key] ?? 0) * 100);
      return Math.round(cents * (allocated + items.length) / count) - Math.round(cents * allocated / count);
    });
    allocated += items.length;
    const freight = items.reduce((sum, item) => sum + Math.round((item.amount ?? 0) * 100), 0);
    const shared = extras.reduce((sum, value) => sum + value, 0);
    return { entity, items, extras, freight, shared };
  });

  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const image = await doc.embedPng(logo);
  const logoSize = image.scaleToFit(48, 48);
  const safeText = (value: string) => Array.from(value, char => supported.has(char.codePointAt(0)!) ? char : ' ').join('');
  let page: PDFPage;
  let y = 0;
  let rowIndex = 0;

  function text(value: string, x: number, at: number, size: number, strong = false, color = ink) {
    page.drawText(safeText(value), { x, y: at, size, font: strong ? bold : regular, color });
  }

  function rule(at: number, x = left, length = tableWidth) {
    page.drawLine({ start: { x, y: at }, end: { x: x + length, y: at }, thickness: .5, color: border });
  }

  function startPage() {
    page = doc.addPage([width, height]);
    page.drawRectangle({ x: 0, y: 0, width, height, color: cream });
    page.drawRectangle({ x: left, y: 810, width: tableWidth, height: 5, color: green });
    page.drawImage(image, { x: 30, y: 750, ...logoSize });
    text('MSP COFFEE P LTD. | MOGANAD & STANMORE ESTATES', 90, 791, 8, true, muted);
    text('Courier Bill Allocation', 90, 768, 19, true, green);
    text(`Billing period: ${formatDate(invoice.periodFrom)} to ${formatDate(invoice.periodTo)}`, 90, 750, 11, true);
    rule(739);
    text(`Credit bill: ${invoice.invoiceNumber}`, 30, 725, 8, true);
    text(draft ? 'Draft - review before approval' : 'Prepared bill', 390, 725, 8, false, muted);
    text(`${invoice.courier} | Invoice date: ${formatDate(invoice.invoiceDate)} | Amounts in INR`, 30, 709, 8, false, muted);
    y = 690;
  }

  type Columns = readonly (readonly [string, number])[];
  function row(columns: Columns, values: string[], kind: 'heading' | 'body' | 'total', numericFrom: number) {
    const rowHeight = kind === 'body' ? 17 : 21;
    const strong = kind !== 'body';
    const font = strong ? bold : regular;
    const size = kind === 'total' ? 8.5 : 8;
    if (strong || rowIndex++ % 2 === 0) {
      page.drawRectangle({ x: left, y: y - rowHeight, width: tableWidth, height: rowHeight, color: strong ? band : shade });
    }
    let x = left;
    values.forEach((value, index) => {
      const columnWidth = columns[index][1];
      const textWidth = font.widthOfTextAtSize(safeText(value), size);
      const fitted = Math.min(size, size * (columnWidth - 9) / Math.max(1, textWidth));
      const offset = index >= numericFrom ? columnWidth - 5 - textWidth * fitted / size : 5;
      text(value, x + offset, y - (rowHeight + fitted) / 2 + 1, fitted, strong, strong ? green : ink);
      x += columnWidth;
    });
    y -= rowHeight;
    rule(y);
  }

  function heading(label: string, columns: Columns, numericFrom: number) {
    text(label, left + 5, y, 9, true, green);
    y -= 7;
    rowIndex = 0;
    row(columns, columns.map(([label]) => label), 'heading', numericFrom);
  }

  startPage();
  heading('AMOUNTS PAYABLE BY ENTITY', summaryColumns, 1);
  for (const { entity, items, extras, freight, shared } of allocations) {
    row(summaryColumns, [entity, String(items.length), amount(freight / 100),
      ...extras.map(value => amount(value / 100)), amount((freight + shared) / 100)], 'body', 1);
  }
  row(summaryColumns, ['CREDIT BILL TOTAL', String(count), amount(invoice.subtotal),
    ...charges.map(([key]) => amount(invoice[key] ?? 0)), amount(invoice.total)], 'total', 1);

  y -= 25;
  text('PACKAGE DETAILS', left + 5, y, 9, true, green);
  y -= 21;
  for (const { entity, items, shared } of allocations) {
    if (y < 120) startPage();
    heading(`${entity} | ${items.length} ${items.length === 1 ? 'package' : 'packages'}`, packageColumns, 2);
    for (const [index, item] of items.entries()) {
      if (y < 65) {
        startPage();
        heading(`${entity} | Continued`, packageColumns, 2);
      }
      const share = (Math.round(shared * (index + 1) / items.length) - Math.round(shared * index / items.length)) / 100;
      row(packageColumns, [item.tracking, formatDate(item.sent), amount(item.amount), amount(share),
        amount(item.amount === null ? null : item.amount + share)], 'body', 2);
    }
    y -= 20;
  }

  if (y < 112) startPage();
  text('Each package retains its freight charge. Shared charges are allocated by package count.', left + 5, y, 8, false, muted);
  y -= 40;
  for (const [index, [name, role]] of [
    ['Ramesh', 'Prepared by'], ['Ponraj', 'Checked by · Cashier'], ['Chandrashekaran', 'Approved by · Manager'],
  ].entries()) {
    const x = left + 5 + 179 * index;
    rule(y, x, 154);
    text(name, x, y - 13, 8, true);
    text(role, x, y - 26, 7.2, false, muted);
    text('Date: __________________', x, y - 39, 7, false, muted);
  }

  const pages = doc.getPages();
  for (const [index, printedPage] of pages.entries()) {
    page = printedPage;
    rule(27);
    text(`${invoice.invoiceNumber} | Courier Bill Allocation`, 30, 15, 7, false, muted);
    text(`${index + 1} / ${pages.length}`, 540, 15, 7, false, muted);
  }
  doc.setTitle(`MSP Coffee - Courier Bill Allocation - ${invoice.invoiceNumber}`);
  return Buffer.from(await doc.save());
}
