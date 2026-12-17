import 'dotenv/config';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const BUFFER_BYTES = 64 * 1024 * 1024;
const shared = new SharedArrayBuffer(BUFFER_BYTES + 8);
const header = new Int32Array(shared, 0, 2);
const bytes = new Uint8Array(shared, 8);
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const worker = new Worker(fileURLToPath(new URL('./mysqlWorker.js', import.meta.url)), {
  execArgv: [],
  workerData: {
    shared,
    config: {
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'micro_360',
      connectTimeout: 10000
    }
  }
});

function waitForState(expected, timeout = 30000) {
  const result = Atomics.wait(header, 0, expected, timeout);
  if (result === 'timed-out') throw new Error('Timed out waiting for the MySQL database worker');
}

function readResponse() {
  const length = Atomics.load(header, 1);
  const response = JSON.parse(decoder.decode(bytes.subarray(0, length)));
  Atomics.store(header, 0, 0);
  Atomics.notify(header, 0);
  if (response.error) {
    const error = new Error(response.error.message);
    error.code = response.error.code;
    error.sqlState = response.error.sqlState;
    throw error;
  }
  return response;
}

const startupDeadline = Date.now() + 30000;
while (Atomics.load(header, 0) !== 2) {
  const state = Atomics.load(header, 0);
  const remaining = startupDeadline - Date.now();
  if (remaining <= 0) throw new Error('Timed out connecting to the configured MySQL database');
  Atomics.wait(header, 0, state, remaining);
}
const startupResponse = readResponse();
if (!startupResponse.ready) throw new Error('MySQL worker failed to initialize');

function execute(sql, params = []) {
  const encoded = encoder.encode(JSON.stringify({ sql, params }));
  if (encoded.byteLength > bytes.byteLength) throw new Error('MySQL request exceeds the configured buffer size');
  bytes.set(encoded);
  Atomics.store(header, 1, encoded.byteLength);
  Atomics.store(header, 0, 1);
  Atomics.notify(header, 0);
  waitForState(1);
  const response = readResponse();
  if (response.rows) return response.rows;
  return response.result || { affectedRows: 0, insertId: 0 };
}

const db = {
  prepare(sql) {
    return {
      all(...params) {
        return execute(sql, params);
      },
      get(...params) {
        return execute(sql, params)[0];
      },
      run(...params) {
        const result = execute(sql, params);
        return { changes: result.affectedRows || 0, lastInsertRowid: result.insertId || 0 };
      }
    };
  },
  exec(sql) {
    const statement = String(sql || '').trim();
    if (/^CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_staff_username_unique/i.test(statement)) {
      const indexes = execute('SHOW INDEX FROM staff');
      if (!indexes.some((index) => index.Key_name === 'idx_staff_username')) {
        execute('CREATE INDEX idx_staff_username ON staff (username)');
      }
      return;
    }
    if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS/i.test(statement)) {
      const m = statement.match(/^CREATE\s+(UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+([\w]+)\s+ON\s+([\w]+)\s*\(([^)]+)\)/i);
      if (!m) throw new Error(`Unsupported index declaration: ${statement}`);
      const indexes = execute(`SHOW INDEX FROM \`${m[3]}\``);
      if (!indexes.some((index) => index.Key_name === m[2])) {
        execute(`CREATE ${m[1] || ''}INDEX \`${m[2]}\` ON \`${m[3]}\` (${m[4]})`);
      }
      return;
    }
    execute(statement);
  },
  syncMissingColumns(sql) {
    const source = String(sql || '');
    const createRe = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([\w]+)\s*\(/gi;
    let match;
    while ((match = createRe.exec(source))) {
      const table = match[1];
      let cursor = createRe.lastIndex;
      let depth = 1;
      let quote = '';
      while (cursor < source.length && depth > 0) {
        const char = source[cursor++];
        if (quote) {
          if (char === quote) quote = '';
          continue;
        }
        if (char === "'" || char === '"' || char === '`') quote = char;
        else if (char === '(') depth++;
        else if (char === ')') depth--;
      }
      const body = source.slice(createRe.lastIndex, cursor - 1);
      const definitions = [];
      let start = 0;
      depth = 0;
      quote = '';
      for (let i = 0; i < body.length; i++) {
        const char = body[i];
        if (quote) {
          if (char === quote) quote = '';
          continue;
        }
        if (char === "'" || char === '"' || char === '`') quote = char;
        else if (char === '(') depth++;
        else if (char === ')') depth--;
        else if (char === ',' && depth === 0) {
          definitions.push(body.slice(start, i).trim());
          start = i + 1;
        }
      }
      definitions.push(body.slice(start).trim());
      const present = new Set(execute(`SHOW COLUMNS FROM \`${table}\``).map((col) => String(col.name || col.Field).toLowerCase()));
      for (const definition of definitions) {
        const column = definition.match(/^([a-zA-Z_][\w]*)\s+(.+)$/s);
        if (!column || /^(PRIMARY|UNIQUE|CONSTRAINT|FOREIGN|CHECK)\b/i.test(column[1])) continue;
        if (present.has(column[1].toLowerCase())) continue;
        execute(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
        present.add(column[1].toLowerCase());
      }
      createRe.lastIndex = cursor;
    }
  },
  ensureLongTextColumns(table, columns) {
    const existing = new Map(execute(`SHOW COLUMNS FROM \`${table}\``).map((col) => [
      String(col.name || col.Field).toLowerCase(), col
    ]));
    for (const column of columns) {
      const info = existing.get(column.toLowerCase());
      if (!info || /^longtext|^mediumtext|^text/i.test(info.type || info.Type || '')) continue;
      const nullable = (info.notnull ?? (info.Null === 'NO' ? 1 : 0)) ? 'NOT NULL' : 'NULL';
      execute(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` LONGTEXT ${nullable}`);
    }
  },
  close() {
    Atomics.store(header, 0, 4);
    Atomics.notify(header, 0);
    worker.terminate();
  }
};

export default db;
