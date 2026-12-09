// Team-wise exports built in the browser with no libraries: a real .xlsx workbook and a PDF.
// The PDF pages are drawn on a canvas (so any language in names renders correctly) and embedded as JPEG images.

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const encoder = new TextEncoder();

// ---------------------------------------------------------------- shared helpers
function concat(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------- ZIP (stored, no compression)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true); // UTF-8 names
    head.setUint16(8, 0, true);      // stored
    head.setUint16(10, 0, true);
    head.setUint16(12, 0x21, true);  // 1980-01-01
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    head.setUint16(28, 0, true);
    local.push(new Uint8Array(head.buffer), name, data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralBytes = concat(central);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralBytes.length, true);
  end.setUint32(16, offset, true);
  return concat([...local, centralBytes, new Uint8Array(end.buffer)]);
}

// ---------------------------------------------------------------- XLSX
const xml = (value) => String(value ?? '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

// A cell is a string, a number, or { v, s } where s is 'head' | 'title' | 'bold' | 'money'.
const STYLE = { head: 1, title: 2, bold: 3, money: 4 };

function sheetXml(sheet) {
  const widths = sheet.widths ?? [];
  const cols = widths.length
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = sheet.rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (cell === null || cell === undefined || cell === '') return '';
      const value = typeof cell === 'object' ? cell.v : cell;
      const style = typeof cell === 'object' && cell.s ? ` s="${STYLE[cell.s]}"` : '';
      const ref = `${columnName(c)}${r + 1}`;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${style}><v>${value}</v></c>`;
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  const freeze = sheet.freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.freeze}" topLeftCell="A${sheet.freeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${freeze}${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

function sheetName(name, used) {
  const base = (String(name ?? '').replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').trim() || 'Sheet').slice(0, 31);
  let candidate = base;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildXlsx(sheets) {
  const used = new Set();
  const named = sheets.map((sheet) => ({ ...sheet, name: sheetName(sheet.name, used) }));
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF5B2FC9"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
</styleSheet>`;
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${named.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${named.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${named.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${named.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles },
    ...named.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) }))
  ];
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ---------------------------------------------------------------- PDF
const PAGE_W = 1240, PAGE_H = 1754, MARGIN = 70; // A4 at 150 dpi
const PT_W = 595.28, PT_H = 841.89;

function fit(ctx, text, width) {
  let value = String(text ?? '');
  if (ctx.measureText(value).width <= width) return value;
  while (value.length > 1 && ctx.measureText(`${value}…`).width > width) value = value.slice(0, -1);
  return `${value}…`;
}

const safeColor = (value) => (/^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? value : '#5b2fc9');

function addFooters(pages) {
  pages.forEach((page, index) => {
    const c = page.getContext('2d');
    c.fillStyle = '#9a94ad';
    c.font = `500 19px ${FONT}`;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillText('Crick Sha Auction', MARGIN, PAGE_H - MARGIN + 10);
    c.textAlign = 'right';
    c.fillText(`Page ${index + 1} of ${pages.length}`, PAGE_W - MARGIN, PAGE_H - MARGIN + 10);
  });
}

// data: { title, subtitle, currency, teams: [{ name, color, summary, rows: [[#, player, club/place, style, price]] }] }
function drawPages(data) {
  const pages = [];
  let canvas, ctx, y;

  const newPage = (first) => {
    canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = 'middle';
    pages.push(canvas);
    y = MARGIN;
    if (first) {
      ctx.fillStyle = '#24124f';
      ctx.font = `800 46px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(fit(ctx, data.title, PAGE_W - MARGIN * 2), MARGIN, y + 24);
      ctx.fillStyle = '#6b6580';
      ctx.font = `500 25px ${FONT}`;
      ctx.fillText(fit(ctx, data.subtitle, PAGE_W - MARGIN * 2), MARGIN, y + 72);
      y += 112;
    }
  };

  const cols = { n: MARGIN + 14, player: MARGIN + 74, club: MARGIN + 430, style: MARGIN + 700, priceRight: PAGE_W - MARGIN - 14 };
  const tableHead = () => {
    ctx.fillStyle = '#f0ecfa';
    ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, 38);
    ctx.fillStyle = '#4a3f70';
    ctx.font = `700 19px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('#', cols.n, y + 19);
    ctx.fillText('PLAYER', cols.player, y + 19);
    ctx.fillText('CLUB / PLACE', cols.club, y + 19);
    ctx.fillText('STYLE', cols.style, y + 19);
    ctx.textAlign = 'right';
    ctx.fillText('PRICE', cols.priceRight, y + 19);
    y += 38;
  };

  newPage(true);
  for (const team of data.teams) {
    const need = 70 + 38 + 44 * Math.min(2, Math.max(1, team.rows.length)) + 20;
    if (y + need > PAGE_H - MARGIN - 40) newPage(false);
    ctx.fillStyle = safeColor(team.color);
    ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, 62);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.font = `800 31px ${FONT}`;
    ctx.fillText(fit(ctx, team.name, 600), MARGIN + 18, y + 31);
    ctx.textAlign = 'right';
    ctx.font = `600 22px ${FONT}`;
    ctx.fillText(fit(ctx, team.summary, 520), PAGE_W - MARGIN - 18, y + 31);
    y += 62;
    tableHead();
    if (!team.rows.length) {
      ctx.fillStyle = '#8a849c';
      ctx.font = `italic 500 22px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('No players acquired.', cols.player, y + 22);
      y += 44;
    }
    team.rows.forEach((row, index) => {
      if (y + 44 > PAGE_H - MARGIN - 40) {
        newPage(false);
        ctx.fillStyle = safeColor(team.color);
        ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, 46);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'left';
        ctx.font = `700 24px ${FONT}`;
        ctx.fillText(fit(ctx, `${team.name} (continued)`, 700), MARGIN + 18, y + 23);
        y += 46;
        tableHead();
      }
      if (index % 2) { ctx.fillStyle = '#faf9fd'; ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, 44); }
      ctx.fillStyle = '#9a94ad';
      ctx.font = `500 21px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(String(row[0]), cols.n, y + 22);
      ctx.fillStyle = '#1d1538';
      ctx.font = `700 22px ${FONT}`;
      ctx.fillText(fit(ctx, row[1], cols.club - cols.player - 14), cols.player, y + 22);
      ctx.fillStyle = '#4a4560';
      ctx.font = `500 21px ${FONT}`;
      ctx.fillText(fit(ctx, row[2], cols.style - cols.club - 14), cols.club, y + 22);
      ctx.fillText(fit(ctx, row[3], cols.priceRight - 150 - cols.style), cols.style, y + 22);
      ctx.fillStyle = '#1d1538';
      ctx.font = `700 22px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(row[4], cols.priceRight, y + 22);
      ctx.strokeStyle = '#ebe8f3';
      ctx.beginPath(); ctx.moveTo(MARGIN, y + 44); ctx.lineTo(PAGE_W - MARGIN, y + 44); ctx.stroke();
      y += 44;
    });
    y += 34;
  }

  addFooters(pages);
  return pages;
}

const jpegBytes = (canvas) => new Promise((resolve, reject) => canvas.toBlob(
  async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('Could not create the PDF page.'))),
  'image/jpeg', 0.92
));

export async function buildPdf(data) {
  return pdfFromPages(drawPages(data));
}

async function pdfFromPages(pages) {
  const images = [];
  for (const page of pages) images.push(await jpegBytes(page));

  // Object numbers: 1 catalog, 2 page tree, then per page: page, content, image.
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (chunk) => { const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk; parts.push(bytes); length += bytes.length; };
  const object = (number, body) => { offsets[number] = length; push(`${number} 0 obj\n`); push(body); push('\nendobj\n'); };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((_, i) => {
    const base = 3 + i * 3;
    object(base, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PT_W} ${PT_H}] /Resources << /XObject << /Im${i} ${base + 2} 0 R >> >> /Contents ${base + 1} 0 R >>`);
    const content = `q ${PT_W} 0 0 ${PT_H} 0 0 cm /Im${i} Do Q`;
    object(base + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[base + 2] = length;
    push(`${base + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${PAGE_W} /Height ${PAGE_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${images[i].length} >>\nstream\n`);
    push(images[i]);
    push('\nendstream\nendobj\n');
  });

  const count = 3 + pages.length * 3;
  const xrefAt = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return new Blob([concat(parts)], { type: 'application/pdf' });
}

// ---------------------------------------------------------------- Player list PDF (photo, name, place, club)
function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function roundedPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// data: { title, subtitle, players: [{ name, place, club, photo, icon }] }
async function drawListPages(data) {
  const photos = await Promise.all(data.players.map((player) => loadImage(player.photo)));
  const pages = [];
  const ROW = 96, PHOTO = 76;
  const cols = { n: MARGIN + 14, photo: MARGIN + 84, name: MARGIN + 190, place: MARGIN + 550, club: MARGIN + 805 };
  let canvas, ctx, y;

  const newPage = (first) => {
    canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.textBaseline = 'middle';
    pages.push(canvas);
    y = MARGIN;
    if (first) {
      ctx.fillStyle = '#24124f';
      ctx.font = `800 46px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(fit(ctx, data.title, PAGE_W - MARGIN * 2), MARGIN, y + 24);
      ctx.fillStyle = '#6b6580';
      ctx.font = `500 25px ${FONT}`;
      ctx.fillText(fit(ctx, data.subtitle, PAGE_W - MARGIN * 2), MARGIN, y + 72);
      y += 112;
    }
  };
  const head = () => {
    ctx.fillStyle = '#5b2fc9';
    ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, 44);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 20px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('#', cols.n, y + 22);
    ctx.fillText('PHOTO', cols.photo, y + 22);
    ctx.fillText('PLAYER', cols.name, y + 22);
    ctx.fillText('PLACE', cols.place, y + 22);
    ctx.fillText('CLUB', cols.club, y + 22);
    y += 44;
  };

  newPage(true);
  head();
  if (!data.players.length) {
    ctx.fillStyle = '#8a849c';
    ctx.font = `italic 500 24px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('No players registered yet.', cols.name, y + 40);
  }
  data.players.forEach((player, index) => {
    if (y + ROW > PAGE_H - MARGIN - 40) { newPage(false); head(); }
    if (index % 2) { ctx.fillStyle = '#faf9fd'; ctx.fillRect(MARGIN, y, PAGE_W - MARGIN * 2, ROW); }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#9a94ad';
    ctx.font = `500 22px ${FONT}`;
    ctx.fillText(String(index + 1), cols.n, y + ROW / 2);
    // photo, cropped to a square
    const px = cols.photo, py = y + (ROW - PHOTO) / 2;
    ctx.save();
    roundedPath(ctx, px, py, PHOTO, PHOTO, 12);
    ctx.clip();
    const image = photos[index];
    if (image) {
      const scale = Math.max(PHOTO / image.naturalWidth, PHOTO / image.naturalHeight);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      ctx.drawImage(image, px + (PHOTO - w) / 2, py + (PHOTO - h) / 2, w, h);
    } else {
      ctx.fillStyle = '#e4defa';
      ctx.fillRect(px, py, PHOTO, PHOTO);
      ctx.fillStyle = '#5b2fc9';
      ctx.font = `800 32px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText((String(player.name).trim()[0] || '?').toUpperCase(), px + PHOTO / 2, py + PHOTO / 2);
      ctx.textAlign = 'left';
    }
    ctx.restore();
    ctx.fillStyle = '#1d1538';
    ctx.font = `700 28px ${FONT}`;
    const label = (player.icon ? '\u2605 ' : '') + player.name;
    ctx.fillText(fit(ctx, label, cols.place - cols.name - 20), cols.name, y + ROW / 2);
    ctx.fillStyle = '#4a4560';
    ctx.font = `500 25px ${FONT}`;
    ctx.fillText(fit(ctx, player.place || '-', cols.club - cols.place - 20), cols.place, y + ROW / 2);
    ctx.fillText(fit(ctx, player.club || '-', PAGE_W - MARGIN - cols.club - 14), cols.club, y + ROW / 2);
    ctx.strokeStyle = '#ebe8f3';
    ctx.beginPath(); ctx.moveTo(MARGIN, y + ROW); ctx.lineTo(PAGE_W - MARGIN, y + ROW); ctx.stroke();
    y += ROW;
  });
  addFooters(pages);
  return pages;
}

export async function buildListPdf(data) {
  return pdfFromPages(await drawListPages(data));
}
