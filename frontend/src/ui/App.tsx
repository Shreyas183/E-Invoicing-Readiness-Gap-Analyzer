import React, { useEffect, useMemo, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';

type Report = any;

function Badge({ type }: { type: string }) {
  return <span className={`badge ${type}`}>{type}</span>;
}

export default function App() {
  const [step, setStep] = useState<0|1|2>(0);
  const [country, setCountry] = useState('');
  const [erp, setErp] = useState('');
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [qWebhooks, setQWebhooks] = useState(true);
  const [qSandbox, setQSandbox] = useState(true);
  const [qRetries, setQRetries] = useState(false);
  const [loading, setLoading] = useState(false);

  const canNext = useMemo(()=> step===0 ? (country && erp) : step===1 ? (text || file) : true, [step, country, erp, text, file]);

  // Auto-load report if visiting /report/:id on the frontend origin
  useEffect(() => {
    const m = location.pathname.match(/^\/report\/([A-Za-z0-9_-]+)/);
    if (m) {
      const id = m[1];
      (async () => {
        setLoading(true);
        try {
          const r = await fetch(`${API_BASE}/report/${id}`);
          const j = await r.json();
          if (r.ok) {
            setReport(j);
            setStep(2);
          }
        } finally {
          setLoading(false);
        }
      })();
    }
  }, []);

  const doUpload = async () => {
    setLoading(true);
    try {
      let body: any;
      let headers: any = {};
      if (file) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('country', country);
        fd.append('erp', erp);
        body = fd;
      } else {
        body = JSON.stringify({ text, country, erp });
        headers['Content-Type'] = 'application/json';
      }
      const r = await fetch(`${API_BASE}/upload`, { method: 'POST', body, headers });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Upload failed');
      setUploadId(j.uploadId);
      return j.uploadId as string;
    } finally {
      setLoading(false);
    }
  };

  const doAnalyze = async (uid: string) => {
    setLoading(true);
    try {
      const r = await fetch(`${API_BASE}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: uid, questionnaire: { webhooks: qWebhooks, sandbox_env: qSandbox, retries: qRetries } })
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Analyze failed');
      setReport(j);
    } finally {
      setLoading(false);
    }
  };

  const runStep2 = async () => {
    const uid = uploadId || await doUpload();
    if (uid) await doAnalyze(uid);
    setStep(2);
  };

  const copyLink = async () => {
    if (!report?.reportId) return;
    const url = `${location.origin}/report/${report.reportId}`;
    await navigator.clipboard.writeText(url);
    alert('Link copied');
  };

  const downloadJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `report_${report.reportId || 'analysis'}.json`;
    a.click();
  };

  return (
    <div>
      <div className="header">
        <div className="header-inner">
          <div className="title">E-Invoicing Readiness & Gap Analyzer</div>
          <div className="actions">
            {step===2 && <button onClick={downloadJson} className="btn btn-secondary">Download Report JSON</button>}
            {step===2 && <button onClick={copyLink} className="btn btn-secondary">Copy Shareable Link</button>}
          </div>
        </div>
      </div>
      <div className="container">
      <RecentReports />
      <div className="steps">
        <StepBadge active={step===0}>Context</StepBadge>
        <span>→</span>
        <StepBadge active={step===1}>Upload</StepBadge>
        <span>→</span>
        <StepBadge active={step===2}>Results</StepBadge>
      </div>

      {step===0 && (
        <div className="grid" style={{ maxWidth: 520 }}>
          <label>
            <div>ERP</div>
            <input value={erp} onChange={e=>setErp(e.target.value)} placeholder="SAP, Oracle, ..." className="input" />
          </label>
          <label>
            <div>Country</div>
            <input value={country} onChange={e=>setCountry(e.target.value)} placeholder="UAE, KSA, MY" className="input" />
          </label>
          <fieldset className="card">
            <legend>Posture Questionnaire</legend>
            <label style={{ display:'flex', gap:8, alignItems:'center' }}>
              <input type="checkbox" checked={qWebhooks} onChange={e=>setQWebhooks(e.target.checked)} /> Webhooks
            </label>
            <label style={{ display:'flex', gap:8, alignItems:'center' }}>
              <input type="checkbox" checked={qSandbox} onChange={e=>setQSandbox(e.target.checked)} /> Sandbox Env
            </label>
            <label style={{ display:'flex', gap:8, alignItems:'center' }}>
              <input type="checkbox" checked={qRetries} onChange={e=>setQRetries(e.target.checked)} /> Retries
            </label>
          </fieldset>
        </div>
      )}

      {step===1 && (
        <div className="grid">
          <div>Upload CSV/JSON or paste data:</div>
          <input type="file" onChange={e=>setFile(e.target.files?.[0] || null)} />
          <textarea value={text} onChange={e=>setText(e.target.value)} placeholder="Paste CSV or JSON here" rows={8} className="textarea" />
        </div>
      )}

      {step===2 && (<Results report={report} onCopy={copyLink} onDownload={downloadJson} />)}

      <div className="controls">
        {step>0 && <button onClick={()=>setStep(step-1)} className="btn btn-secondary">Back</button>}
        {step<2 && <button disabled={!canNext || loading} onClick={()=> step===0 ? setStep(1) : runStep2()} className="btn btn-primary">{loading ? 'Working...' : 'Next'}</button>}
      </div>
      <div className="footer">© 2025 E-Invoicing Analyzer · Scores and mapping are approximate guidance. By Shreyas Chougule</div>
      </div>
    </div>
  );
}

function StepBadge({ active, children }: { active: boolean, children: React.ReactNode }) {
  return (
    <div className={active ? 'step active' : 'step'}>{children}</div>
  );
}

function RecentReports() {
  const [items, setItems] = React.useState<any[]>([]);
  React.useEffect(() => {
    (async ()=>{
      try {
        const r = await fetch(`${API_BASE}/reports?limit=5`);
        if (!r.ok) return;
        const j = await r.json();
        setItems(j || []);
      } catch {}
    })();
  }, []);
  if (!items.length) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 12, color: '#6b7280' }}>Recent Reports</div>
      <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
        {items.map((it)=> (
          <a key={it.id} href={`/report/${it.id}`} style={{ fontSize: 12, padding:'4px 8px', background:'#f3f4f6', borderRadius:8, textDecoration:'none', color:'#111827' }}>
            {it.id} ({it.scores_overall})
          </a>
        ))}
      </div>
    </div>
  );
}

function Results({ report, onCopy, onDownload }: { report: any, onCopy: ()=>void, onDownload: ()=>void }) {
  if (!report) return <div className="card">No report yet. Run analysis.</div>;
  const s = report.scores || {};
  const cov = report.coverage || { matched: [], close: [], missing: [] };
  const prev = report.preview || { columns: [], rows: [], types: {} };
  return (
    <div className="grid">
      <section className="card">
        <h3>Scores</h3>
        {report.readiness && <div className="readiness">Readiness: {report.readiness}</div>}
        <ScoreBar label="Data" value={s.data||0} />
        <ScoreBar label="Coverage" value={s.coverage||0} />
        <ScoreBar label="Rules" value={s.rules||0} />
        <ScoreBar label="Posture" value={s.posture||0} />
        <div className="score-label" style={{ fontWeight: 600 }}>Overall: {s.overall||0}</div>
      </section>
      <section className="card">
        <h3>Table Preview</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {prev.columns.map((c: string) => (
                  <th key={c}>{c} <Badge type={prev.types[c]} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {prev.rows.map((r: any, idx: number) => (
                <tr key={idx}>
                  {prev.columns.map((c: string) => (
                    <td key={c}>{String(r[c] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <h3>Coverage</h3>
        <div className="coverage">
          <div>
            <div className="pill">Matched</div>
            <ul>{cov.matched.map((m: string) => <li key={m}>{m}</li>)}</ul>
          </div>
          <div>
            <div className="pill">Close</div>
            <ul>{(cov.close||[]).map((c: any, i: number) => <li key={i}>{c.target} ↔ {c.candidate} ({c.confidence})</li>)}</ul>
          </div>
          <div>
            <div className="pill">Missing</div>
            <ul>{cov.missing.map((m: string) => <li key={m}>{m}</li>)}</ul>
          </div>
        </div>
      </section>
      <section className="card">
        <h3>Rule Findings</h3>
        <ul>
          {(report.ruleFindings||[]).map((f: any, i: number) => (
            <li key={i}>
              <span style={{ fontWeight: 600 }}>{f.rule}</span>: {f.ok ? 'PASS' : 'FAIL'}
              {!f.ok && f.exampleLine && (
                <span> — example line {f.exampleLine} expected {f.expected} got {f.got}</span>
              )}
              {!f.ok && f.value && (<span> — value {f.value}</span>)}
            </li>
          ))}
        </ul>
        {(report.fixTips && report.fixTips.length > 0) && (
          <div style={{ marginTop: 8 }}>
            <div className="pill">Fix tips</div>
            <ul>
              {report.fixTips.map((t: string, i: number) => (<li key={i}>{t}</li>))}
            </ul>
          </div>
        )}
      </section>
      {(report.hints && report.hints.length > 0) && (
        <section className="card">
          <h3>Close-match hints</h3>
          <ul>
            {report.hints.map((h: string, i: number) => (<li key={i}>{h}</li>))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ScoreBar({ label, value }: { label: string, value: number }) {
  return (
    <div className="score-row">
      <div className="score-label">{label}: {value}</div>
      <div className="bar"><div className="fill" style={{ width: `${value}%` }} /></div>
    </div>
  );
}

const thStyle: React.CSSProperties = {} as any;
const tdStyle: React.CSSProperties = {} as any;


