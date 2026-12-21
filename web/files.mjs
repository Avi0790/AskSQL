// Delimited text and .xlsx are read entirely in memory. No remote parser or CDN.
const fileLimits = {
  bytes: 12 * 1024 * 1024,
  rows: 100000,
  columns: 100,
  cells: 1000000,
  field: 32768,
};
function fileCheck(ok, message) {
  if (!ok) throw Error(message);
}
function cellBudget(r, c) {
  fileCheck(
    r <= fileLimits.rows + 1 &&
      c <= fileLimits.columns &&
      r * c <= fileLimits.cells + fileLimits.columns,
    "Use up to 100,000 rows, 100 columns and one million cells. Split this table into smaller files.",
  );
}
function fileText(u8) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    throw Error("Save this file as UTF-8 CSV or an Excel workbook.");
  }
}
function delimiterFor(text) {
  let q = false,
    hits = { ",": 0, "\t": 0, ";": 0 };
  for (const ch of text) {
    if (ch === '"') q = !q;
    else if (!q && /[\r\n]/.test(ch) && Object.values(hits).some(Boolean))
      break;
    else if (!q && Object.hasOwn(hits, ch)) hits[ch]++;
  }
  return Object.keys(hits).sort((a, b) => hits[b] - hits[a])[0];
}
export function readDelimited(text, separator) {
  text = text.replace(/^\uFEFF/, "");
  fileCheck(
    !text.includes("\0"),
    "Use a UTF-8 CSV or TSV file without binary characters.",
  );
  const sep = separator || delimiterFor(text);
  let rows = [],
    row = [],
    value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? "\n";
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += ch;
    } else if (ch === sep || ch === "\r" || ch === "\n") {
      row.push(value);
      value = "";
      closed = false;
      cellBudget(rows.length + 1, row.length);
      if (ch !== sep) {
        if (row.some((x) => x.trim() !== "")) rows.push(row);
        row = [];
        if (ch === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (ch === '"' && !value && !closed) quoted = true;
    else if (closed && /[ \t]/.test(ch)) continue;
    else {
      fileCheck(
        !closed && ch !== '"',
        "Check the quotation marks in record " + (rows.length + 1) + ".",
      );
      value += ch;
    }
    fileCheck(
      value.length <= fileLimits.field,
      "A cell exceeds 32,768 characters.",
    );
  }
  fileCheck(
    !quoted,
    "A quoted field never closed. Check the file and try again.",
  );
  return rows;
}

// Standard ZIP directory, limited to stored/deflated worksheet parts. Read no
// attachments, external resources or macros. Enforce byte limits during inflate.
async function workbookParts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p) => view.getUint16(p, true),
    u32 = (p) => view.getUint32(p, true);
  const invalid =
    "This isn’t a readable .xlsx file. Export an unencrypted workbook or UTF-8 CSV.";
  let end = bytes.length - 22;
  for (
    ;
    end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50;
    end--
  ) {}
  fileCheck(
    end >= 0 &&
      u32(end) === 0x06054b50 &&
      end + 22 + u16(end + 20) === bytes.length,
    invalid,
  );
  const parts = new Map(),
    n = u16(end + 10);
  fileCheck(n <= 1500 && u16(end + 4) === 0 && u16(end + 6) === 0, invalid);
  let offset = u32(end + 16),
    sum = 0;
  for (let i = 0; i < n; i++) {
    fileCheck(
      offset + 46 <= end &&
        u32(offset) === 0x02014b50 &&
        !(u16(offset + 8) & 1),
      invalid,
    );
    const len = u16(offset + 28),
      name = fileText(bytes.subarray(offset + 46, offset + 46 + len));
    fileCheck(!parts.has(name) && !/vbaProject\.bin$/i.test(name), invalid);
    const size = u32(offset + 24);
    sum += size;
    fileCheck(
      sum <= 40 * 1024 * 1024,
      "Workbook exceeds 40 MB expanded. Export the sheet as CSV.",
    );
    parts.set(name, {
      size,
      method: u16(offset + 10),
      length: u32(offset + 20),
      at: u32(offset + 42),
      crc: u32(offset + 16),
    });
    offset += 46 + len + u16(offset + 30) + u16(offset + 32);
  }
  const crcTable = Uint32Array.from({ length: 256 }, (_, v) => {
    for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
    return v;
  });
  return async (name, optional = false) => {
    if (optional && !parts.has(name)) return null;
    fileCheck(parts.has(name), invalid);
    const { at, method, size, length, crc } = parts.get(name);
    fileCheck(
      at + 30 <= end && u32(at) === 0x04034b50 && [0, 8].includes(method),
      invalid,
    );
    const start = at + 30 + u16(at + 26) + u16(at + 28);
    fileCheck(start + length <= end, invalid);
    let data = bytes.subarray(start, start + length);
    if (method === 8) {
      fileCheck(
        typeof DecompressionStream !== "undefined",
        "This browser cannot unpack .xlsx. Export this sheet as CSV.",
      );
      const reader = new Blob([data])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      const out = new Uint8Array(size);
      let used = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          fileCheck(used + chunk.value.length <= size, invalid);
          out.set(chunk.value, used);
          used += chunk.value.length;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      fileCheck(used === size, invalid);
      data = out;
    }
    let checksum = 0xffffffff;
    for (const v of data)
      checksum = (checksum >>> 8) ^ crcTable[(checksum ^ v) & 255];
    fileCheck(
      data.length === size && (checksum ^ 0xffffffff) >>> 0 === crc,
      invalid,
    );
    const xml = fileText(data);
    fileCheck(!/<!DOCTYPE|<!ENTITY/i.test(xml), invalid);
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    fileCheck(!doc.getElementsByTagName("parsererror").length, invalid);
    return doc;
  };
}
async function openWorkbook(bytes) {
  const get = await workbookParts(bytes);
  const all = (e, t) => Array.from(e?.getElementsByTagNameNS("*", t) ?? []);
  const book = await get("xl/workbook.xml"),
    rels = await get("xl/_rels/workbook.xml.rels");
  const epoch = /^(true|1)$/i.test(
    all(book, "workbookPr")[0]?.getAttribute("date1904"),
  );
  const targets = new Map(
    all(rels, "Relationship")
      .filter(
        (r) =>
          !r.getAttribute("TargetMode") &&
          r.getAttribute("Type")?.endsWith("/worksheet"),
      )
      .map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]),
  );
  const sheets = all(book, "sheet")
    .filter((s) => !["hidden", "veryHidden"].includes(s.getAttribute("state")))
    .map((s) => {
      const rel = Array.from(s.attributes).find(
        (a) => a.localName === "id",
      )?.value;
      const target = targets.get(rel);
      return {
        name: s.getAttribute("name"),
        path: target?.startsWith("/") ? target.slice(1) : "xl/" + target,
      };
    })
    .filter((s) => /^xl\/worksheets\/[^/]+\.xml$/.test(s.path));
  fileCheck(
    sheets.length,
    "No visible worksheets. Export a visible table to CSV.",
  );
  const text = (t) =>
    all(t, "t")
      .map((s) => s.textContent)
      .join("");
  const strings = all(await get("xl/sharedStrings.xml", true), "si").map(text);
  const styles = await get("xl/styles.xml", true);
  const custom = new Map(
    all(styles, "numFmt").map((f) => [
      +f.getAttribute("numFmtId"),
      f.getAttribute("formatCode"),
    ]),
  );
  const dates = all(all(styles, "cellXfs")[0], "xf").map((f) => {
    const id = +f.getAttribute("numFmtId"),
      fmt = (custom.get(id) || "").replace(/"[^"]*"|\[[^\]]*\]/g, "");
    return (id >= 14 && id <= 17) || id === 22 || /[yd]/i.test(fmt);
  });
  return {
    names: sheets.map((s) => s.name),
    async read(index) {
      const doc = await get(sheets[index].path),
        grid = [];
      fileCheck(
        !all(doc, "mergeCell").length,
        "Unmerge cells and use one header row before opening this sheet.",
      );
      for (const row of all(doc, "row")) {
        const cells = [];
        if (grid.length) cellBudget(grid.length + 1, grid[0].length);
        for (const c of all(row, "c")) {
          const letters = c.getAttribute("r")?.match(/^[A-Z]+/i)?.[0] || "";
          let col = 0;
          for (const ch of letters.toUpperCase())
            col = col * 26 + ch.charCodeAt(0) - 64;
          if (!col) col = cells.length + 1;
          cellBudget(grid.length + 1, col);
          const type = c.getAttribute("t"),
            raw = all(c, "v")[0]?.textContent ?? "";
          fileCheck(
            !all(c, "f").length,
            "This sheet contains formulas. Paste values into a new sheet or export CSV first.",
          );
          fileCheck(
            type !== "e",
            "Fix spreadsheet errors before opening this sheet.",
          );
          let val = raw;
          if (type === "s") val = strings[Number(raw)];
          else if (type === "inlineStr") val = text(c);
          else if (type === "b") val = raw === "1" ? "TRUE" : "FALSE";
          else if (
            raw &&
            (!type || type === "n") &&
            dates[+c.getAttribute("s")]
          ) {
            const n = Number(raw);
            fileCheck(
              Number.isFinite(n) &&
                n >= 0 &&
                n <= 2958465 &&
                !(Math.floor(n) === 60 && !epoch),
              "Check the dates in this sheet.",
            );
            const shift = epoch ? 24107 : n < 60 ? 25568 : 25569;
            const stamp = new Date(
              Math.round((n - shift) * 86400000),
            ).toISOString();
            val = stamp.slice(0, Number.isInteger(n) ? 10 : 19);
          }
          fileCheck(
            typeof val === "string" && val.length <= fileLimits.field,
            "Invalid Excel cell or shared text.",
          );
          if (val !== "") cells[col - 1] = val;
        }
        if (!cells.length) continue;
        const width = grid[0]?.length ?? cells.length;
        fileCheck(
          cells.length <= width,
          "This sheet has values beyond the header row.",
        );
        grid.push(Array.from({ length: width }, (_, i) => cells[i] ?? ""));
      }
      return grid;
    },
  };
}
export async function openTableFile(file) {
  fileCheck(
    file && file.size > 0 && file.size <= fileLimits.bytes,
    "Choose a nonempty CSV, TSV or XLSX file up to 12 MB.",
  );
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xlsx$/i.test(file.name)) return openWorkbook(bytes);
  fileCheck(
    /\.(csv|tsv)$/i.test(file.name),
    "Choose CSV, TSV or XLSX. Export older .xls files as CSV.",
  );
  return {
    names: [],
    read: async () =>
      readDelimited(
        fileText(bytes),
        /\.tsv$/i.test(file.name) ? "\t" : undefined,
      ),
  };
}
function parseCellNumber(x) {
  if (!/^[+-]?\$?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/.test(x))
    return null;
  const n = Number(x.replace(/[,$]/g, ""));
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER
    ? n
    : null;
}
export function columnKey(x) {
  return x
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, " ");
}
// Find two spellings that differ only in the case of A to Z. SQLite's NOCASE
// treats exactly those as equal, and so does a filter on this column.
function mixedCase(xs) {
  const seen = new Map();
  for (const x of xs) {
    const key = x.replace(/[A-Z]+/g, (s) => s.toLowerCase());
    const first = seen.get(key);
    if (first === undefined) seen.set(key, x);
    else if (first !== x) return [first, x];
  }
  return null;
}
// SQL that groups a column, and the name to show for each group.
export function groupColumn(c) {
  const name = quoteColumn(c.name);
  return c.mixed
    ? { shown: "MIN(" + name + ")", by: name + " COLLATE NOCASE" }
    : { shown: name, by: "1" };
}
export function mixedNote(c) {
  return c?.mixed
    ? " " +
        c.name +
        " values that differ only in capital letters count as one, such as “" +
        c.mixed.join("” and “") +
        "”."
    : "";
}
export function describeTable(grid) {
  fileCheck(
    grid.length > 1,
    "Include a header row and at least one nonempty data row.",
  );
  const [headers, ...rows] = grid;
  fileCheck(
    rows.length <= fileLimits.rows &&
      rows.length * headers.length <= fileLimits.cells,
    "Use up to 100,000 data rows and one million cells.",
  );
  cellBudget(rows.length, headers.length);
  const names = headers.map((x) => x.trim());
  fileCheck(
    names.every((n) => n && n.length <= 80 && !/[\x00-\x1f`]/.test(n)),
    "Use nonempty column names up to 80 characters without backticks or line breaks.",
  );
  fileCheck(
    new Set(names.map(columnKey)).size === names.length,
    "Column names must be unique. Spaces and underscores are equivalent.",
  );
  for (const [i, row] of rows.entries())
    fileCheck(
      row.length === names.length,
      "Record " +
        (i + 2) +
        " has " +
        row.length +
        " fields. Expected " +
        names.length +
        ". Check the delimiters.",
    );
  const columns = names.map((name, i) => {
    const xs = rows.map((row) => row[i].trim()).filter(Boolean);
    const identifier =
      /(^|[\s_])(id|zip|code|phone|sku|postal|year)([\s_]|$)/i.test(name);
    const numeric =
      xs.length && !identifier && xs.every((x) => parseCellNumber(x) !== null);
    const date =
      xs.length &&
      xs.every(
        (x) =>
          /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(x) &&
          Number.isFinite(Date.parse(x)) &&
          new Date(x.slice(0, 10)).toISOString().slice(0, 10) ===
            x.slice(0, 10),
      );
    const values = new Set(xs.slice(0, 50000)); // only a hint for short, explicit filters
    const examples = Array.from(values).slice(0, 3);
    const text = !numeric && !date;
    return {
      name,
      i,
      kind: numeric ? "number" : date ? "date" : "text",
      blank: rows.length - xs.length,
      examples,
      mixed: text ? mixedCase(xs) : null,
      values:
        !numeric && values.size <= 500 && xs.length <= 50000
          ? Array.from(values)
          : [],
    };
  });
  return { columns, rows };
}
export function quoteColumn(s) {
  return '"' + s.replaceAll('"', '""') + '"';
}
export function importTable(SQL, table) {
  const db = new SQL.Database();
  const cols = table.columns;
  try {
    db.run(
      "CREATE TABLE dataset (" +
        cols
          .map(
            (c) =>
              quoteColumn(c.name) + (c.kind === "number" ? " REAL" : " TEXT"),
          )
          .join(", ") +
        ")",
    );
    db.run("BEGIN");
    const statement = db.prepare(
      "INSERT INTO dataset VALUES (" + cols.map(() => "?").join(",") + ")",
    );
    try {
      for (const row of table.rows)
        statement.run(
          row.map((s, i) => {
            s = s.trim();
            return !s
              ? null
              : cols[i].kind === "number"
                ? parseCellNumber(s)
                : s;
          }),
        );
    } finally {
      statement.free();
    }
    db.run("COMMIT");
    db.run("PRAGMA query_only=ON");
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
