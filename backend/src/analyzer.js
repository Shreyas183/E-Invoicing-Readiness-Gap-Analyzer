import { parse as parseCsv } from 'csv-parse/sync';
import dayjs from 'dayjs';

const ALLOWED_CURRENCIES = ['AED', 'SAR', 'MYR', 'USD'];

const GETS_KEYS = [
  'invoice.id', 'invoice.issue_date', 'invoice.currency', 'invoice.total_excl_vat', 'invoice.vat_amount', 'invoice.total_incl_vat',
  'seller.name', 'seller.trn', 'seller.country', 'seller.city',
  'buyer.name', 'buyer.trn', 'buyer.country', 'buyer.city',
  'lines[].sku', 'lines[].description', 'lines[].qty', 'lines[].unit_price', 'lines[].line_total'
];

const HEADER_KEYS = new Set(['invoice.id','invoice.issue_date','invoice.currency','invoice.total_excl_vat','invoice.vat_amount','invoice.total_incl_vat']);
const SELLER_KEYS = new Set(['seller.name','seller.trn','seller.country','seller.city']);
const BUYER_KEYS = new Set(['buyer.name','buyer.trn','buyer.country','buyer.city']);
const LINE_KEYS = new Set(['lines[].sku','lines[].description','lines[].qty','lines[].unit_price','lines[].line_total']);

const EXPECTED_TYPES = {
  'invoice.id': 'text',
  'invoice.issue_date': 'date',
  'invoice.currency': 'text',
  'invoice.total_excl_vat': 'number',
  'invoice.vat_amount': 'number',
  'invoice.total_incl_vat': 'number',
  'seller.name': 'text',
  'seller.trn': 'text',
  'seller.country': 'text',
  'seller.city': 'text',
  'buyer.name': 'text',
  'buyer.trn': 'text',
  'buyer.country': 'text',
  'buyer.city': 'text',
  'lines[].sku': 'text',
  'lines[].description': 'text',
  'lines[].qty': 'number',
  'lines[].unit_price': 'number',
  'lines[].line_total': 'number'
};

function normalize(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.startsWith(b) || b.startsWith(a)) return 0.8;
  if (a.includes(b) || b.includes(a)) return 0.6;
  const minLen = Math.min(a.length, b.length);
  let common = 0;
  for (let ch of new Set(a)) if (b.includes(ch)) common++;
  return Math.max(0, Math.min(0.5, common / minLen));
}

function inferType(value) {
  if (value === null || value === undefined || value === '') return 'empty';
  if (!isNaN(Number(value))) return 'number';
  if (dayjs(String(value)).isValid() && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) return 'date';
  return 'text';
}

function limitRows(rows, limit = 200) {
  return rows.slice(0, Math.min(rows.length, limit));
}

function parseInput(rawText) {
  const text = rawText.trim();
  try {
    const json = JSON.parse(text);
    if (Array.isArray(json)) return { format: 'json', rows: limitRows(json) };
    if (Array.isArray(json.rows)) return { format: 'json', rows: limitRows(json.rows) };
  } catch {}
  const records = parseCsv(text, { columns: true, skip_empty_lines: true });
  return { format: 'csv', rows: limitRows(records) };
}

function buildFieldMap(rows) {
  if (!rows.length) return { columns: [], types: {} };
  const columns = Object.keys(rows[0]);
  const types = {};
  for (const col of columns) {
    let counts = { number: 0, date: 0, text: 0, empty: 0 };
    for (const r of rows.slice(0, 50)) {
      counts[inferType(r[col]) || 'text']++;
    }
    const best = Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][0];
    types[col] = best;
  }
  return { columns, types };
}

function matchCoverage(columns, types) {
  const normalizedCols = columns.map(c => ({ raw: c, norm: normalize(c), type: types[c] }));
  const matched = [];
  const close = [];
  const missing = [];

  for (const key of GETS_KEYS) {
    const leaf = key.replace('lines[].', '').split('.').join(' ');
    const targetNorm = normalize(leaf);
    let best = { score: 0, col: null };
    for (const { raw, norm, type } of normalizedCols) {
      const scoreBase = similarity(norm, targetNorm);
      const tokensT = targetNorm.split(' ');
      const tokensN = norm.split(' ');
      const overlap = tokensT.filter(t => tokensN.includes(t)).length;
      let score = scoreBase + (overlap >= 1 ? 0.2 : 0) + (norm === targetNorm ? 0.5 : 0);
      const expected = EXPECTED_TYPES[key] || 'text';
      if ((expected === 'number' && type !== 'number') || (expected === 'date' && type !== 'date')) {
        score -= 0.5;
      }
      if (score > best.score) best = { score, col: raw };
    }
    if (best.score >= 1.0) matched.push(key);
    else if (best.score >= 0.6) close.push({ target: key, candidate: best.col, confidence: Number(best.score.toFixed(2)) });
    else missing.push(key);
  }
  return { matched, close, missing };
}

function ruleChecks(rows, coverage) {
  const findings = [];

  const synonymMap = {
    total_excl_vat: ['total_excl_vat','total net','totalnet','net total','subtotal','total excl vat','subtotal amount'],
    vat_amount: ['vat_amount','vat','tax_amount','tax'],
    total_incl_vat: ['total_incl_vat','grand total','grandtotal','total with vat','total incl vat','total'],
    qty: ['qty','quantity','lineqty','qty.'],
    unit_price: ['unit_price','unit price','price','lineprice','unitprice'],
    line_total: ['line_total','line total','amount','linetotal','line amount'],
    date: ['issue_date','invoice_date','date','issued_on'],
    currency: ['currency','curr']
  };

  const findCol = (targets, used = new Set()) => {
    const cols = rows.length ? Object.keys(rows[0]) : [];
    let best = null, score = 0;
    for (const c of cols) {
      if (used.has(c)) continue;
      const n = normalize(c);
      for (const t of targets) {
        const tn = normalize(t);
        const sBase = similarity(n, tn);
        const tokensT = tn.split(' ');
        const tokensN = n.split(' ');
        const overlap = tokensT.filter(tok => tokensN.includes(tok)).length;
        const exact = n === tn ? 0.5 : 0;
        const s = sBase + (overlap >= 1 ? 0.2 : 0) + exact;
        if (s > score) { score = s; best = c; }
      }
    }
    return best;
  };

  let totalsOk = true;
  let totalsExample = null;
  const used = new Set();
  const exclTargets = [...synonymMap.total_excl_vat];
  const vatTargets = [...synonymMap.vat_amount];
  const inclTargets = [...synonymMap.total_incl_vat];
  const exclCol = findCol(exclTargets, used); if (exclCol) used.add(exclCol);
  const vatCol = findCol(vatTargets, used); if (vatCol) used.add(vatCol);
  const inclCol = findCol(inclTargets, used); if (inclCol) used.add(inclCol);
  if (exclCol && vatCol && inclCol) {
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      const r = rows[i];
      const a = Number(r[exclCol]);
      const b = Number(r[vatCol]);
      const c = Number(r[inclCol]);
      if (isFinite(a) && isFinite(b) && isFinite(c)) {
        if (Math.abs(a + b - c) > 0.01) { totalsOk = false; totalsExample = { exampleLine: i+1, expected: Number((a+b).toFixed(2)), got: Number(c.toFixed(2)) }; break; }
      }
    }
  }
  findings.push({ rule: 'TOTALS_BALANCE', ok: totalsOk, ...(totalsOk ? {} : totalsExample) });

  let lineOk = true; let lineExample = null;
  const qtyCol = findCol(synonymMap.qty);
  const unitCol = findCol(synonymMap.unit_price, qtyCol ? new Set([qtyCol]) : new Set());
  const lineTotalCol = findCol(synonymMap.line_total, new Set([...(qtyCol?[qtyCol]:[]), ...(unitCol?[unitCol]:[])]));
  if (qtyCol && unitCol && lineTotalCol) {
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      const r = rows[i];
      const q = Number(r[qtyCol]);
      const u = Number(r[unitCol]);
      const lt = Number(r[lineTotalCol]);
      if (isFinite(q) && isFinite(u) && isFinite(lt)) {
        if (Math.abs(q * u - lt) > 0.01) { lineOk = false; lineExample = { exampleLine: i+1, expected: Number((q*u).toFixed(2)), got: Number(lt.toFixed(2)) }; break; }
      }
    }
  }
  findings.push({ rule: 'LINE_MATH', ok: lineOk, ...(lineOk ? {} : lineExample) });

  let dateOk = true;
  const dateCol = findCol(synonymMap.date);
  if (dateCol) {
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      const v = String(rows[i][dateCol] || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) { dateOk = false; break; }
      const d = dayjs(v, 'YYYY-MM-DD', true);
      if (!d.isValid()) { dateOk = false; break; }
    }
  }
  findings.push({ rule: 'DATE_ISO', ok: dateOk });

  let currOk = true; let badCurrency = null;
  const currCol = findCol(synonymMap.currency);
  if (currCol) {
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      const v = String(rows[i][currCol] || '').toUpperCase();
      if (v && !ALLOWED_CURRENCIES.includes(v)) { currOk = false; badCurrency = v; break; }
    }
  }
  findings.push({ rule: 'CURRENCY_ALLOWED', ok: currOk, ...(currOk ? {} : { value: badCurrency }) });

  let trnOk = true;
  const buyerTrnCol = findCol(['buyer_trn','buyer.trn','buyer tax id','buyer_vat']);
  const sellerTrnCol = findCol(['seller_trn','seller.trn','seller tax id','seller_vat']);
  if (buyerTrnCol && sellerTrnCol) {
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
      const b = rows[i][buyerTrnCol];
      const s = rows[i][sellerTrnCol];
      if (!String(b || '').trim() || !String(s || '').trim()) { trnOk = false; break; }
    }
  }
  findings.push({ rule: 'TRN_PRESENT', ok: trnOk });

  return findings;
}

function computeScores(parsedRows, fieldTypes, coverage, findings, questionnaire) {
  const maxRows = parsedRows.length;
  const parsedShare = maxRows > 0 ? 1 : 0;
  const typeQuality = Object.values(fieldTypes).length
    ? Object.values(fieldTypes).filter(t => t === 'number' || t === 'date' || t === 'text').length / Object.values(fieldTypes).length
    : 0;
  const dataScore = Math.round(100 * (0.6 * parsedShare + 0.4 * typeQuality));

  // Coverage weighting: header/seller/buyer higher
  const weightFor = (k) => HEADER_KEYS.has(k) || SELLER_KEYS.has(k) || BUYER_KEYS.has(k) ? 2 : 1;
  const totalWeight = GETS_KEYS.reduce((acc,k)=>acc+weightFor(k),0);
  const matchedWeight = coverage.matched.reduce((acc,k)=>acc+weightFor(k),0);
  const coverageScore = Math.round(100 * (matchedWeight / totalWeight));

  const rulesPassed = findings.filter(f => f.ok).length;
  const rulesScore = Math.round(100 * (rulesPassed / 5));

  const postureInputs = {
    webhooks: !!questionnaire?.webhooks,
    sandbox_env: !!questionnaire?.sandbox_env,
    retries: !!questionnaire?.retries,
  };
  const postureScore = Math.round(100 * (Object.values(postureInputs).filter(Boolean).length / 3));

  const overall = Math.round(
    0.25 * dataScore + 0.35 * coverageScore + 0.30 * rulesScore + 0.10 * postureScore
  );

  return { data: dataScore, coverage: coverageScore, rules: rulesScore, posture: postureScore, overall };
}

export async function analyzeUpload(uploadRow, questionnaire) {
  const { raw_text, country, erp } = uploadRow;
  const { rows } = parseInput(raw_text);

  const previewRows = rows.slice(0, 20);
  const { columns, types } = buildFieldMap(rows);
  const coverage = matchCoverage(columns, types);
  const ruleFindings = ruleChecks(rows, coverage);
  const scores = computeScores(rows, types, coverage, ruleFindings, questionnaire);

  const readiness = scores.overall < 40 ? 'Low' : scores.overall < 70 ? 'Medium' : 'High';

  const gaps = [];
  for (const m of coverage.missing) gaps.push(`Missing ${m}`);
  for (const f of ruleFindings) if (!f.ok) {
    if (f.rule === 'CURRENCY_ALLOWED' && f.value) gaps.push(`Invalid currency ${f.value}`);
    else if (f.rule === 'DATE_ISO') gaps.push('Invalid dates (use YYYY-MM-DD)');
    else gaps.push(`${f.rule} failed`);
  }

  // Close-match hints (simple template) and fix tips
  const hints = (coverage.close || []).map(c => `${c.candidate} likely maps to ${c.target} (name similarity)`);
  const fixTips = [];
  for (const f of ruleFindings) if (!f.ok) {
    if (f.rule === 'DATE_ISO') fixTips.push('Use ISO date format YYYY-MM-DD');
    if (f.rule === 'CURRENCY_ALLOWED' && f.value) fixTips.push(`Use allowed currency codes: AED, SAR, MYR, USD (found ${f.value})`);
    if (f.rule === 'TOTALS_BALANCE') fixTips.push('Ensure total_incl_vat ≈ total_excl_vat + vat_amount (±0.01)');
    if (f.rule === 'LINE_MATH') fixTips.push('Ensure line_total ≈ qty * unit_price (±0.01)');
    if (f.rule === 'TRN_PRESENT') fixTips.push('Populate buyer.trn and seller.trn');
  }

  return {
    readiness,
    scores,
    coverage,
    ruleFindings,
    gaps,
    hints,
    fixTips,
    preview: { columns, rows: previewRows, types },
    meta: {
      rowsParsed: rows.length,
      linesTotal: null,
      country: country || null,
      erp: erp || null,
      db: 'sqlite'
    }
  };
}

export { GETS_KEYS };


