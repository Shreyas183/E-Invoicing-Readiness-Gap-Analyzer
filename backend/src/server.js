import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { nanoid } from 'nanoid';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { initDb, dbRun, dbGet, dbAll } from './store.js';
import PDFDocument from 'pdfkit';
import { analyzeUpload } from './analyzer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

await initDb();

app.get('/health', async (_req, res) => {
  try {
    const row = await dbGet('SELECT 1 as ok');
    res.json({ ok: true, db: row?.ok === 1 });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

app.post('/upload', upload.single('file'), async (req, res) => {
  try {
    const id = 'u_' + nanoid(8);
    const createdAt = new Date().toISOString();
    const { country = null, erp = null, text: textBody } = req.body || {};

    let rawText = null;
    if (req.file) {
      rawText = req.file.buffer.toString('utf8');
    } else if (typeof textBody === 'string') {
      rawText = textBody;
    } else {
      return res.status(400).json({ error: 'Provide multipart file or body.text' });
    }

    await dbRun(
      'INSERT INTO uploads (id, created_at, country, erp, raw_text) VALUES (?, ?, ?, ?, ?)',
      [id, createdAt, country, erp, rawText]
    );

    res.json({ uploadId: id });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

app.post('/analyze', async (req, res) => {
  try {
    const { uploadId, questionnaire } = req.body || {};
    if (!uploadId) return res.status(400).json({ error: 'uploadId required' });
    const upload = await dbGet('SELECT * FROM uploads WHERE id = ?', [uploadId]);
    if (!upload) return res.status(404).json({ error: 'Upload not found' });

    const analysis = await analyzeUpload(upload, questionnaire || {});
    const reportId = 'r_' + nanoid(8);
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    await dbRun(
      'INSERT INTO reports (id, upload_id, created_at, scores_overall, report_json, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [reportId, uploadId, createdAt, analysis.scores.overall, JSON.stringify({ ...analysis, reportId }), expiresAt]
    );

    res.json({ ...analysis, reportId });
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

app.get('/report/:id', async (req, res) => {
  try {
    const report = await dbGet('SELECT report_json FROM reports WHERE id = ?', [req.params.id]);
    if (!report) return res.status(404).json({ error: 'Report not found' });
    const json = JSON.parse(report.report_json);
    res.json(json);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

app.get('/share/:id', async (req, res) => {
  try {
    const row = await dbGet('SELECT report_json FROM reports WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).send('Not found');
    const r = JSON.parse(row.report_json);
    const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Report ${r.reportId}</title>
      <style>body{font-family:system-ui,Segoe UI,Arial;margin:24px;} .bar{height:10px;background:#eee;border-radius:999px} .fill{height:10px;background:#2563eb;border-radius:999px}
      .pill{display:inline-block;padding:2px 8px;background:#f3f4f6;border-radius:999px;margin-right:6px;margin-bottom:4px}
      </style></head><body>
      <h2>E-Invoicing Readiness Report</h2>
      <div>Report ID: ${r.reportId}</div>
      <div>Readiness: <b>${r.readiness || ''}</b></div>
      <h3>Scores</h3>
      <div>Data: ${r.scores.data}</div><div class="bar"><div class="fill" style="width:${r.scores.data}%"></div></div>
      <div>Coverage: ${r.scores.coverage}</div><div class="bar"><div class="fill" style="width:${r.scores.coverage}%"></div></div>
      <div>Rules: ${r.scores.rules}</div><div class="bar"><div class="fill" style="width:${r.scores.rules}%"></div></div>
      <div>Posture: ${r.scores.posture}</div><div class="bar"><div class="fill" style="width:${r.scores.posture}%"></div></div>
      <div style="margin-top:6px;font-weight:600">Overall: ${r.scores.overall}</div>
      <h3>Coverage</h3>
      <div><div class="pill">Matched</div> ${r.coverage.matched.map((m) => `<span class=pill>${m}</span>`).join('')}</div>
      <div><div class="pill">Close</div> ${(r.coverage.close || []).map((c) => `<span class=pill>${c.target} ↔ ${c.candidate} (${c.confidence})</span>`).join('')}</div>
      <div><div class="pill">Missing</div> ${r.coverage.missing.map((m) => `<span class=pill>${m}</span>`).join('')}</div>
      <h3>Rule Findings</h3>
      <ul>${(r.ruleFindings || []).map(f => `<li><b>${f.rule}</b>: ${f.ok ? 'PASS' : 'FAIL'}${!f.ok && f.exampleLine ? ` — example line ${f.exampleLine} expected ${f.expected} got ${f.got}` : ''}${!f.ok && f.value ? ` — value ${f.value}` : ''}</li>`).join('')}</ul>
      </body></html>`;
    res.setHeader('Content-Type', 'text/html');
    res.send(html);
  } catch (e) {
    res.status(500).send(String(e));
  }
});

app.get('/report/:id.pdf', async (req, res) => {
  try {
    const row = await dbGet('SELECT report_json FROM reports WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).send('Not found');
    const r = JSON.parse(row.report_json);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=report_${r.reportId}.pdf`);
    const doc = new PDFDocument({ margin: 40 });
    doc.pipe(res);
    doc.fontSize(18).text('E-Invoicing Readiness Report', { underline: false });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Report ID: ${r.reportId}`);
    doc.text(`Readiness: ${r.readiness || ''}`);
    doc.moveDown();
    const addScore = (label, val) => { doc.fontSize(12).text(`${label}: ${val}`); };
    addScore('Data', r.scores.data);
    addScore('Coverage', r.scores.coverage);
    addScore('Rules', r.scores.rules);
    addScore('Posture', r.scores.posture);
    addScore('Overall', r.scores.overall);
    doc.moveDown();
    doc.fontSize(14).text('Coverage');
    doc.fontSize(10).text('Matched:');
    doc.text((r.coverage.matched || []).join(', '));
    doc.text('Close:');
    doc.text((r.coverage.close || []).map(c => `${c.target} ↔ ${c.candidate} (${c.confidence})`).join(', '));
    doc.text('Missing:');
    doc.text((r.coverage.missing || []).join(', '));
    doc.moveDown();
    doc.fontSize(14).text('Rule Findings');
    (r.ruleFindings || []).forEach(f => {
      doc.fontSize(10).text(`${f.rule}: ${f.ok ? 'PASS' : 'FAIL'}${!f.ok && f.exampleLine ? ` — example line ${f.exampleLine} expected ${f.expected} got ${f.got}` : ''}${!f.ok && f.value ? ` — value ${f.value}` : ''}`);
    });
    doc.end();
  } catch (e) {
    res.status(500).send(String(e));
  }
});
app.get('/reports', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(parseInt(req.query.limit) || 10, 50));
    const rows = await dbAll('SELECT id, upload_id, created_at, scores_overall FROM reports ORDER BY created_at DESC LIMIT ?', [limit]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});

const staticDir = path.join(__dirname, '..', '..', 'frontend', 'dist');
app.use(express.static(staticDir));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/report') || req.path.startsWith('/share')) return next();
  const indexHtml = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
  next();
});

const DEFAULT_PORT = parseInt(process.env.PORT) || 4000;
const MAX_PORT_TRIES = 10;

function startServer(startPort, maxTries) {
  return new Promise((resolve, reject) => {
    let port = startPort;
    const server = app.listen(port);

    server.on('listening', () => {
      console.log(`API listening on :${port}`);
      resolve({ server, port });
    });

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        server.close();
        if (port - startPort + 1 >= maxTries) {
          reject(new Error(`Ports ${startPort}-${port} all in use`));
        } else {
          console.warn(`Port ${port} in use, trying ${port + 1}`);
          port += 1;
          // try next port after a tiny delay to avoid tight loop
          setTimeout(() => {
            startServer(port, maxTries - (port - startPort)).then(resolve).catch(reject);
          }, 50);
        }
      } else {
        reject(err);
      }
    });
  });
}

startServer(DEFAULT_PORT, MAX_PORT_TRIES).catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});


