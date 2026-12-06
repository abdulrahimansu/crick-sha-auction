// Reads team squads from an Excel (.xlsx) workbook, a CSV file or typed text. It runs in the browser with no
// libraries: a workbook is a ZIP of XML files, which DecompressionStream can unpack.

const decoder = new TextDecoder();

export const SQUAD_COLUMNS = ['Team', 'Player', 'Place', 'Batting style', 'Bowling style', 'Captain'];

// ---------------------------------------------------------------- CSV / text
/** Splits CSV text into rows of cells. The separator (comma, semicolon or tab) is picked from the first line. */
export function parseCsv(input) {
  const source = String(input ?? '').replace(/^\uFEFF/, '');
  const first = source.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of first) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch]++;
  }
  const delimiter = Object.keys(counts).reduce((best, ch) => (counts[ch] > counts[best] ? ch : best), ',');

  const rows = [];
  let row = [], cell = '';
  quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- XLSX
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined')
    throw new Error('This browser cannot open Excel files. Save the sheet as CSV, or update your browser.');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Returns a Map of file name to bytes for the ZIP entries that `accept` allows. */
async function unzip(buffer, accept) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file. Use the template, or save your sheet as .xlsx or .csv.');
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const size = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const local = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    pos += 46 + nameLength + extraLength + commentLength;
    if (!accept(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflateRaw(data));
    else throw new Error('This Excel file uses a format that cannot be read. Save it again as .xlsx or .csv.');
  }
  return files;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (value) => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code) => {
  if (code[0] !== '#') return ENTITIES[code.toLowerCase()];
  const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
  try { return String.fromCodePoint(point); } catch { return ''; }
});

const textOf = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
  .map((match) => unescapeXml(match[1])).join('');

const columnIndex = (letters) => letters.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Rows of cell text from the first sheet of a workbook. */
export async function readXlsxRows(buffer) {
  const files = await unzip(buffer, (name) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name));
  const read = (name) => (files.has(name) ? decoder.decode(files.get(name)) : '');
  let sheetPath = null;
  const first = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(read('xl/workbook.xml'));
  if (first) {
    const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${first[1]}"[^>]*>`).exec(read('xl/_rels/workbook.xml.rels'));
    const target = rel && /\bTarget="([^"]+)"/.exec(rel[0]);
    if (target) sheetPath = target[1].replace(/^\//, '').replace(/^(?!xl\/)/, 'xl/');
  }
  if (!sheetPath || !files.has(sheetPath)) sheetPath = [...files.keys()].filter((name) => name.startsWith('xl/worksheets/')).sort()[0];
  if (!sheetPath) throw new Error('No sheet was found in this Excel file.');

  const shared = (read('xl/sharedStrings.xml').match(/<si\b[\s\S]*?<\/si>/g) ?? []).map(textOf);
  const rows = [];
  for (const rowMatch of read(sheetPath).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    let next = 0;
    for (const cell of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Za-z]+)\d+"/.exec(cell[1]);
      const column = ref ? columnIndex(ref[1]) : next;
      const type = /\bt="([^"]+)"/.exec(cell[1])?.[1];
      const body = cell[2] ?? '';
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (raw !== undefined) value = unescapeXml(raw);
      row[column] = value;
      next = column + 1;
    }
    rows.push(Array.from(row, (value) => value ?? ''));
  }
  return rows;
}

/** Reads a chosen .xlsx / .csv / .txt file into rows of cell text. */
export async function readFileRows(file) {
  const name = String(file?.name ?? '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return readXlsxRows(await file.arrayBuffer());
  if (name.endsWith('.xls')) throw new Error('Old .xls files are not supported. Save the file as .xlsx or .csv and try again.');
  return parseCsv(await file.text());
}

// ---------------------------------------------------------------- squads
const isCaptain = (value) => /^(c|captain|cap|yes|y|true|1|\(c\))$/i.test(String(value ?? '').trim());
const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');

/** Groups [{ name, players: [{ name, place, battingStyle, bowlingStyle, captain }] }] from a sheet with a header row. */
export function squadsFromSheet(rows, fallbackTeam = '') {
  const table = rows.map((row) => row.map((cell) => String(cell ?? '').trim())).filter((row) => row.some(Boolean));
  if (!table.length) throw new Error('The file is empty.');
  const header = table[0].map(norm);
  const find = (...names) => header.findIndex((title) => names.includes(title));
  const col = {
    player: find('player', 'players', 'playername', 'name'),
    team: find('team', 'teamname'),
    place: find('place', 'city', 'location', 'town'),
    bat: find('battingstyle', 'batting', 'bat'),
    bowl: find('bowlingstyle', 'bowling', 'bowl'),
    captain: find('captain', 'role')
  };
  if (col.player < 0) throw new Error('The first row must be column titles, including "Player". Download the template to see the format.');
  const groups = new Map();
  let team = '';
  table.slice(1).forEach((row, index) => {
    const name = row[col.player];
    if (!name) return;
    if (col.team >= 0 && row[col.team]) team = row[col.team];
    const teamName = col.team >= 0 ? team : fallbackTeam;
    if (!teamName) throw new Error(`Row ${index + 2} has no team. Fill the Team column, or type the team name above.`);
    if (!groups.has(teamName.toLowerCase())) groups.set(teamName.toLowerCase(), { name: teamName, players: [] });
    groups.get(teamName.toLowerCase()).players.push({
      name,
      place: col.place >= 0 ? row[col.place] : '',
      battingStyle: col.bat >= 0 ? row[col.bat] : '',
      bowlingStyle: col.bowl >= 0 ? row[col.bowl] : '',
      captain: col.captain >= 0 && isCaptain(row[col.captain])
    });
  });
  if (!groups.size) throw new Error('No players were found in the file.');
  return [...groups.values()];
}

/** One team from typed lines: "Name, Place, Batting style, Bowling style". Add (C) after the name for the captain. */
export function squadFromText(input, teamName) {
  if (!teamName) throw new Error('Enter the team name.');
  const players = [];
  for (const row of parseCsv(input)) {
    let name = String(row[0] ?? '').trim();
    if (!name) continue;
    const captain = /\s*[(\[]\s*(c|captain)\s*[)\]]\s*$/i.test(name) || /\*$/.test(name);
    name = name.replace(/\s*[(\[]\s*(c|captain)\s*[)\]]\s*$/i, '').replace(/\*$/, '').trim();
    players.push({
      name, place: String(row[1] ?? '').trim(), battingStyle: String(row[2] ?? '').trim(),
      bowlingStyle: String(row[3] ?? '').trim(), captain
    });
  }
  if (!players.length) throw new Error('Add at least one player.');
  return [{ name: teamName, players }];
}

/** A ready-made workbook layout: the sheet to hand to buildXlsx. */
export function squadTemplate() {
  const head = SQUAD_COLUMNS.map((v) => ({ v, s: 'head' }));
  return {
    name: 'Squads',
    widths: [24, 26, 18, 18, 22, 10],
    rows: [
      head,
      ['Team One', 'Player name', 'Karkala', 'Right-hand bat', 'Right-arm fast', 'Yes'],
      ['Team One', 'Second player', 'Mangalore', 'Left-hand bat', 'Right-arm off spin', ''],
      ['Team Two', 'Another player', 'Udupi', 'Right-hand bat', '', 'Yes']
    ]
  };
}
