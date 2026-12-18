// Builds the printable people list (A4 landscape) for /api/export.pdf.
// Noto Sans is embedded because the built-in PDF fonts can't show macrons (ā, ē, ī, ō, ū).
const path = require('node:path');
const PDFDocument = require('pdfkit');

const FONT = path.join(__dirname, 'fonts', 'NotoSans-Regular.ttf');
const BOLD = path.join(__dirname, 'fonts', 'NotoSans-Bold.ttf');
const MARGIN = 36; const SIZE = 7.5; const PAD = 3;

// [heading, width in points, value from a row]. Widths add up to the usable page width (842 - 2 * 36 = 770).
const nzDate = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}/${y}`; };
const COLUMNS = [
  ['ID', 30, (r) => r.ApplicantID],
  ['Name', 120, (r) => [r.LastName, [r.FirstName, r.MiddleNames].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
  ['Born', 48, (r) => nzDate(r.DOB)],
  ['Age', 24, (r) => r.Age],
  ['Gender', 34, (r) => r.Gender],
  ['Status', 96, (r) => r.Status],
  ['Constituency', 62, (r) => r.Constituency],
  ['Address', 112, (r) => [r.Address0, r.Address1, r.Address2, r.Address3].filter(Boolean).join(', ')],
  ['Phone', 70, (r) => [r.PhoneNumber, r.Mobile].filter(Boolean).join('\n')],
  ['Email', 128, (r) => r.Email],
  ['Deceased', 46, (r) => (r.Deceased ? nzDate(r.DeceasedDate) || 'Yes' : '')],
];

function peoplePdf(rows, { exportedBy, date, group, ages }) {
  const who = `${group ? `${group} people` : 'All people'}${ages ? ` ${ages}` : ''}`;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: MARGIN, bufferPages: true,
    info: { Title: `Harbour: ${who}, ${date}`, Author: 'Harbour', Subject: 'Ngāti Kuri beneficiary records: confidential' } });
  doc.registerFont('body', FONT); doc.registerFont('bold', BOLD);
  const chunks = []; doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  const bottom = () => doc.page.height - MARGIN - 14; // leave room for the footer
  const cells = (values, font) => {
    doc.font(font).fontSize(SIZE);
    let x = MARGIN; let h = 0;
    const out = values.map((v, i) => { const w = COLUMNS[i][1]; const text = v == null ? '' : String(v);
      h = Math.max(h, doc.heightOfString(text, { width: w - 2 * PAD })); const c = { text, x, w }; x += w; return c; });
    return { out, h: h + 2 * PAD, font };
  };
  const draw = ({ out, h, font }, y, shade) => {
    if (shade) doc.rect(MARGIN, y, 770, h).fill(shade);
    doc.fillColor('#1d2420').font(font).fontSize(SIZE);
    out.forEach((c) => doc.text(c.text, c.x + PAD, y + PAD, { width: c.w - 2 * PAD, lineBreak: true }));
    return y + h;
  };
  const header = (y) => { const row = cells(COLUMNS.map(([h]) => h), 'bold'); y = draw(row, y, '#e4e8df');
    doc.moveTo(MARGIN, y).lineTo(MARGIN + 770, y).lineWidth(0.5).strokeColor('#9aa597').stroke(); return y; };

  doc.font('bold').fontSize(16).fillColor('#1d2420').text(`Harbour: ${who}`, MARGIN, MARGIN);
  doc.font('body').fontSize(9).fillColor('#5b6559')
    .text(`${rows.length.toLocaleString('en-NZ')} ${rows.length === 1 ? 'person' : 'people'} (archived records excluded${ages ? '; age is at death for deceased people' : ''}), exported ${nzDate(date)} by ${exportedBy}. Confidential: Ngāti Kuri staff use only.`);
  let y = header(doc.y + 8);
  rows.forEach((r, i) => {
    const row = cells(COLUMNS.map(([, , get]) => get(r)), 'body');
    if (y + row.h > bottom()) { doc.addPage(); y = header(MARGIN); }
    y = draw(row, y, i % 2 ? '#f5f6f2' : null);
  });

  // Footer on every page. Margins are lifted so writing near the edge doesn't start a new page.
  const { start, count } = doc.bufferedPageRange();
  for (let p = start; p < start + count; p += 1) {
    doc.switchToPage(p); const m = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    const fy = doc.page.height - MARGIN + 2;
    doc.font('body').fontSize(7).fillColor('#5b6559')
      .text('Confidential: Ngāti Kuri staff use only', MARGIN, fy, { width: 385, lineBreak: false })
      .text(`Page ${p - start + 1} of ${count}`, MARGIN + 385, fy, { width: 385, align: 'right', lineBreak: false });
    doc.page.margins.bottom = m;
  }
  doc.end();
  return done;
}

module.exports = { peoplePdf };
