import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { label, LABELS } from './labels.js';
import type { Lang } from './labels.js';

/** A stored code or label key (CASH, SALE, net…) is shown translated; free text is shown as is. */
const isKey = (v: unknown): v is string => typeof v === 'string' && Object.hasOwn(LABELS, v);

/** One report = a title, a period and a few tables. Rendered as JSON, PDF or Excel (RAP-*, TRV-06). */
export type ColType = 'TEXT' | 'INTEGER' | 'MONEY' | 'QUANTITY' | 'PERCENT';
export interface Column { key: string; type: ColType }
export interface Table { title: string; columns: Column[]; rows: unknown[][]; total?: unknown[] }
export interface ReportDoc { code: string; restaurant: string; from: string; to: string; tables: Table[]; notes: string[] }

// api/assets: two levels up from src/reporting, three from dist/src/reporting.
const ASSETS = fileURLToPath(new URL(import.meta.url.includes('/dist/') ? '../../../assets/' : '../../assets/', import.meta.url));
const FONT = `${ASSETS}fonts/DejaVuSans.ttf`;
const FONT_BOLD = `${ASSETS}fonts/DejaVuSans-Bold.ttf`;

/** Translates titles, column headers and stored codes (CASH, SALE…) into the chosen language. */
function cell(v: unknown, type: ColType, lang: Lang): string {
  if (v === null || v === undefined) return '';
  if (type === 'MONEY') return (Number(v) + 0).toLocaleString(lang === 'en' ? 'en-US' : 'fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (type === 'QUANTITY') return Number(v).toLocaleString(lang === 'en' ? 'en-US' : 'fr-FR', { maximumFractionDigits: 3 });
  if (type === 'PERCENT') return `${Number(v).toFixed(1)} %`;
  if (type === 'TEXT' && isKey(v)) return label(v, lang);
  return String(v);
}

export function toJson(doc: ReportDoc, lang: Lang) {
  return {
    code: doc.code, title: label(doc.code, lang), restaurant: doc.restaurant, from: doc.from, to: doc.to,
    notes: doc.notes.map((n) => label(n, lang)),
    tables: doc.tables.map((t) => ({
      title: label(t.title, lang),
      columns: t.columns.map((c) => ({ key: c.key, label: label(c.key, lang), type: c.type })),
      rows: t.rows.map((r) => r.map((v, i) => (t.columns[i].type === 'TEXT' && isKey(v) ? label(v, lang) : v))),
      total: t.total?.map((v, i) => (t.columns[i].type === 'TEXT' && isKey(v) ? label(v, lang) : v)),
    })),
  };
}

/**
 * Arabic in PDF: the font engine shapes the letters and lays the line right to left, which also
 * reverses digits and Latin words; reversing those runs first puts them back in reading order.
 */
const arabic = (s: string) => s.replace(/[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 .,%:/\-]*[A-Za-zÀ-ÿ0-9%]|[A-Za-zÀ-ÿ0-9]/g, (m) => [...m].reverse().join(''));
const hasArabic = (s: string) => /[؀-ۿ]/.test(s);

export async function toPdf(doc: ReportDoc, lang: Lang): Promise<Buffer> {
  const rtl = lang === 'ar';
  const pdf = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${label(doc.code, lang)} ${doc.from} ${doc.to}` } });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => pdf.on('end', () => res(Buffer.concat(chunks))));
  pdf.registerFont('r', FONT);
  pdf.registerFont('b', FONT_BOLD);
  const W = pdf.page.width - 80;
  const text = (s: string, x: number, y: number, w: number, opts: { bold?: boolean; size?: number; align?: 'left' | 'right' | 'center' } = {}) => {
    pdf.font(opts.bold ? 'b' : 'r').fontSize(opts.size ?? 8);
    const ar = hasArabic(s);
    pdf.text(ar ? arabic(s).replace(/[()]/g, (c) => (c === '(' ? ')' : '(')) : s, x, y, { width: w, align: opts.align ?? (rtl ? 'right' : 'left'), lineBreak: false, ellipsis: true, features: ar ? ['rtla'] : undefined });
  };

  text(label(doc.code, lang), 40, 40, W, { bold: true, size: 15 });
  text(doc.restaurant, 40, 60, W, { size: 10 });
  text(`${label('period', lang)}: ${doc.from} → ${doc.to}`, 40, 75, W, { size: 9 });
  let y = 98;
  for (const t of doc.tables) {
    if (y > pdf.page.height - 120) { pdf.addPage(); y = 40; }
    text(label(t.title, lang), 40, y, W, { bold: true, size: 11 });
    y += 18;
    const n = t.columns.length;
    const widths = t.columns.map((c) => (c.type === 'TEXT' ? 2 : 1));
    const unit = W / widths.reduce((a, b) => a + b, 0);
    const xs: number[] = [];
    let x = 40;
    for (let i = 0; i < n; i++) { xs.push(x); x += widths[i] * unit; }
    const order = rtl ? [...Array(n).keys()].reverse() : [...Array(n).keys()];
    const xAt = (i: number) => (rtl ? 40 + W - (xs[i] - 40) - widths[i] * unit : xs[i]);
    const row = (values: unknown[], bold = false, header = false) => {
      if (y > pdf.page.height - 60) { pdf.addPage(); y = 40; }
      for (const i of order) {
        const c = t.columns[i];
        const s = header ? String(values[i]) : cell(values[i], c.type, lang);
        const numeric = c.type !== 'TEXT';
        text(s, xAt(i) + 2, y, widths[i] * unit - 4, { bold, align: numeric ? (rtl ? 'left' : 'right') : rtl ? 'right' : 'left' });
      }
      y += 13;
    };
    pdf.rect(40, y - 2, W, 13).fill('#eef1f5').fillColor('black');
    row(t.columns.map((c) => label(c.key, lang)), true, true);
    for (const r of t.rows) row(r);
    if (t.total) {
      pdf.moveTo(40, y).lineTo(40 + W, y).stroke('#999');
      y += 2;
      row(t.total, true);
    }
    y += 14;
  }
  for (const n of doc.notes) text(`* ${label(n, lang)}`, 40, y, W), (y += 12);
  pdf.end();
  return done;
}

export async function toXlsx(doc: ReportDoc, lang: Lang): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HORECA POS';
  const ws = wb.addWorksheet(label(doc.code, lang).slice(0, 31), { views: [{ rightToLeft: lang === 'ar' }] });
  ws.addRow([`${doc.restaurant} · ${label(doc.code, lang)}`]).font = { bold: true, size: 14 };
  ws.addRow([`${label('period', lang)}: ${doc.from} → ${doc.to}`]);
  ws.addRow([]);
  for (const t of doc.tables) {
    ws.addRow([label(t.title, lang)]).font = { bold: true, size: 12 };
    const head = ws.addRow(t.columns.map((c) => label(c.key, lang)));
    head.font = { bold: true };
    head.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF1F5' } }));
    const put = (values: unknown[], bold = false) => {
      const r = ws.addRow(values.map((v, i) => {
        const type = t.columns[i].type;
        if (v === null || v === undefined) return null;
        if (type === 'TEXT') return isKey(v) ? label(v, lang) : String(v);
        return Number(v);
      }));
      r.font = { bold };
      t.columns.forEach((c, i) => {
        if (c.type === 'MONEY') r.getCell(i + 1).numFmt = '#,##0.00';
        if (c.type === 'QUANTITY') r.getCell(i + 1).numFmt = '#,##0.###';
        if (c.type === 'PERCENT') r.getCell(i + 1).numFmt = '0.0"%"';
      });
    };
    for (const row of t.rows) put(row);
    if (t.total) put(t.total, true);
    ws.addRow([]);
  }
  for (const n of doc.notes) ws.addRow([`* ${label(n, lang)}`]);
  ws.columns.forEach((c) => (c.width = 18));
  ws.getColumn(1).width = 30;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
