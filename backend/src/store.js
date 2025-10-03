import path from 'path';
import { fileURLToPath } from 'url';
import sqlite3 from 'sqlite3';

sqlite3.verbose();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');

let db;

export async function initDb() {
  db = new sqlite3.Database(dbPath);
  await run(
    `CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      created_at TEXT,
      country TEXT,
      erp TEXT,
      raw_text TEXT
    )`
  );
  await run(
    `CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      upload_id TEXT,
      created_at TEXT,
      scores_overall INTEGER,
      report_json TEXT,
      expires_at TEXT
    )`
  );
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

export function dbRun(sql, params = []) { return run(sql, params); }

export function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, function (err, row) {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

export function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, function (err, rows) {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}


