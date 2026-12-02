/**
 * Escape a single CSV cell value, neutralizing spreadsheet formula prefixes
 * (=, +, -, @, tab, carriage return) when generating downloadable exports.
 */
function escapeCsvCell(value, { neutralizeFormulas = true } = {}) {
  let str = String(value ?? '');
  if (neutralizeFormulas && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Serialize a 2D array of rows into a CRLF-delimited CSV string. */
function rowsToCsv(rows, options) {
  return rows.map((row) => row.map((cell) => escapeCsvCell(cell, options)).join(',')).join('\r\n');
}

module.exports = {
  escapeCsvCell,
  rowsToCsv,
};
