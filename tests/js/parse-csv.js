import assert from "node:assert/strict";

/** A strict RFC 4180 reader, written from the RFC and not from `toCsv`. @param {string} text */
export function parseCsv(text) {
  assert.equal(text[0], "\uFEFF", "starts with the mark that says it is UTF-8");
  /** @type {string[][]} */
  const rows = [];
  let at = 1;
  while (at < text.length) {
    const row = [];
    for (;;) {
      const quoted = /"((?:[^"]|"")*)"/y;
      const bare = /[^",\r\n]*/y;
      const field = text[at] === '"' ? quoted : bare;
      field.lastIndex = at;
      const found = field.exec(text);
      assert.ok(found, `a readable field at ${at}`);
      row.push(found[1] === undefined ? found[0] : found[1].replaceAll('""', '"'));
      at = field.lastIndex;
      if (text[at] !== ",") break;
      at += 1;
    }
    assert.equal(text.slice(at, at + 2), "\r\n", `the row ends at ${at}`);
    at += 2;
    rows.push(row);
  }
  return rows;
}
