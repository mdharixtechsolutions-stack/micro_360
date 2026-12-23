import { workerData } from 'node:worker_threads';
import mysql from 'mysql2/promise';

const { shared, config } = workerData;
const header = new Int32Array(shared, 0, 2);
const bytes = new Uint8Array(shared, 8);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

function readMessage() {
  const length = Atomics.load(header, 1);
  return JSON.parse(decoder.decode(bytes.subarray(0, length)));
}

function writeMessage(value) {
  const encoded = encoder.encode(JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? Number(item) : item));
  if (encoded.byteLength > bytes.byteLength) throw new Error('MySQL response exceeds the configured buffer size');
  bytes.set(encoded);
  Atomics.store(header, 1, encoded.byteLength);
  Atomics.store(header, 0, 2);
  Atomics.notify(header, 0);
}

function translateScalarMinMax(sql) {
  const replacements = [];
  let quote = '';
  for (let i = 0; i < sql.length;) {
    const char = sql[i];
    if (quote) {
      if (char === quote && sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      if (char === quote && sql[i - 1] !== '\\') quote = '';
      i++;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      i++;
      continue;
    }
    if (!/[a-z_]/i.test(char)) {
      i++;
      continue;
    }
    const start = i;
    while (i < sql.length && /[a-z_]/i.test(sql[i])) i++;
    const name = sql.slice(start, i).toUpperCase();
    if (name !== 'MAX' && name !== 'MIN') continue;
    let open = i;
    while (/\s/.test(sql[open] || '')) open++;
    if (sql[open] !== '(') continue;
    let depth = 1;
    let nestedQuote = '';
    let hasTopLevelComma = false;
    for (let j = open + 1; j < sql.length && depth > 0; j++) {
      const part = sql[j];
      if (nestedQuote) {
        if (part === nestedQuote && sql[j + 1] === nestedQuote) {
          j++;
          continue;
        }
        if (part === nestedQuote && sql[j - 1] !== '\\') nestedQuote = '';
        continue;
      }
      if (part === "'" || part === '"' || part === '`') nestedQuote = part;
      else if (part === '(') depth++;
      else if (part === ')') depth--;
      else if (part === ',' && depth === 1) hasTopLevelComma = true;
    }
    if (hasTopLevelComma) replacements.push({ start, end: start + name.length, value: name === 'MAX' ? 'GREATEST' : 'LEAST' });
  }
  for (const item of replacements.reverse()) {
    sql = `${sql.slice(0, item.start)}${item.value}${sql.slice(item.end)}`;
  }
  return sql;
}

function translate(sql) {
  let statement = String(sql || '').trim();
  statement = statement.replace(/^BEGIN\s+IMMEDIATE\s*;?$/i, 'START TRANSACTION');
  if (/^PRAGMA\s+(foreign_keys|journal_mode)\s*=/i.test(statement)) return '';
  if (/^PRAGMA\s+table_info\s*\(/i.test(statement)) {
    const table = statement.match(/^PRAGMA\s+table_info\s*\(\s*[`"']?([\w]+)[`"']?\s*\)/i)?.[1];
    if (!table) throw new Error(`Unsupported SQLite metadata query: ${statement}`);
    return `SHOW COLUMNS FROM \`${table}\``;
  }
  if (/sqlite_sequence/i.test(statement)) return '';

  statement = statement
    .replace(/INSERT\s+OR\s+IGNORE\s+INTO/gi, 'INSERT IGNORE INTO')
    .replace(/INSERT\s+OR\s+REPLACE\s+INTO/gi, 'REPLACE INTO')
    .replace(/ON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET/gi, 'ON DUPLICATE KEY UPDATE')
    .replace(/\bexcluded\.([a-zA-Z_][\w]*)/gi, 'VALUES(`$1`)')
    .replace(/\bjulianday\s*\(/gi, 'TO_DAYS(')
    .replace(/\bAS\s+INTEGER\b/gi, 'AS SIGNED')
    .replace(/\bAS\s+TEXT\b/gi, 'AS CHAR')
    .replace(/datetime\s*\(\s*'now'\s*\)/gi, 'CURRENT_TIMESTAMP')
    .replace(/date\s*\(\s*'now'\s*\)/gi, 'CURRENT_DATE')
    .replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY')
    .replace(/\bINTEGER\b/gi, 'BIGINT UNSIGNED')
    .replace(/\bREAL\b/gi, 'DECIMAL(14,4)')
    .replace(/\bTEXT\b/gi, 'VARCHAR(255)');

  statement = translateScalarMinMax(statement);

  statement = statement.replace(/^(\s*`?\w+`?\s+)VARCHAR\(255\)(.*)$/gim, (whole, prefix, rest) => {
    const name = prefix.trim();
    const col = name.replaceAll('`', '').toLowerCase();
    if (/^(created_at|updated_at|punched_at|approved_at|grt_updated_at|grt_checked_at|gps_captured_at)$/.test(col)) {
      return `${prefix}DATETIME${rest.replace(/\s+DEFAULT\s+''/i, '').replace(/\s+DEFAULT\s+CURRENT_DATE/i, '')}`;
    }
    if (/(_data|setting_value|snapshot_json)$/.test(col)) {
      return `${prefix}LONGTEXT${rest.replace(/\s+DEFAULT\s+''/i, '')}`;
    }
    return whole;
  });
  return statement;
}

function normalizeRows(rows, sql) {
  if (!Array.isArray(rows)) return rows;
  if (/^SHOW COLUMNS/i.test(sql)) {
    return rows.map((row) => ({
      name: row.Field,
      notnull: row.Null === 'NO' ? 1 : 0,
      type: row.Type,
      dflt_value: row.Default
    }));
  }
  return rows;
}

let connection;

async function connect() {
  connection = await mysql.createConnection({
    ...config,
    multipleStatements: true,
    dateStrings: true,
    decimalNumbers: true,
    supportBigNumbers: true,
    bigNumberStrings: false
  });
  await connection.query("SET SESSION sql_mode = CONCAT(@@sql_mode, ',PIPES_AS_CONCAT')");
}

function isConnectionClosedError(error) {
  const msg = String(error?.message || '');
  const code = String(error?.code || '');
  return (
    msg.includes('closed state') ||
    code === 'PROTOCOL_CONNECTION_LOST' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ETIMEDOUT'
  );
}

try {
  await connect();
  writeMessage({ ready: true });
} catch (error) {
  writeMessage({ error: { message: error.message, code: error.code } });
}

while (connection) {
  if (Atomics.load(header, 0) === 2) Atomics.wait(header, 0, 2);
  if (Atomics.load(header, 0) === 4) break;
  if (Atomics.load(header, 0) !== 1) {
    Atomics.wait(header, 0, 0);
    continue;
  }
  try {
    const request = readMessage();
    const sql = translate(request.sql);
    if (!sql) {
      writeMessage({ rows: [], result: { affectedRows: 0, insertId: 0 } });
      continue;
    }
    let rows;
    try {
      [rows] = await connection.query(sql, request.params || []);
    } catch (queryError) {
      if (!isConnectionClosedError(queryError)) throw queryError;
      try { await connection.end(); } catch {}
      await connect();
      [rows] = await connection.query(sql, request.params || []);
    }
    if (Array.isArray(rows)) writeMessage({ rows: normalizeRows(rows, sql) });
    else writeMessage({ result: { affectedRows: rows.affectedRows || 0, insertId: rows.insertId || 0 } });
  } catch (error) {
    writeMessage({ error: { message: error.message, code: error.code, sqlState: error.sqlState } });
  }
}

await connection?.end();
