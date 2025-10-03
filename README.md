E-Invoicing Readiness & Gap Analyzer

Stack
- Backend: Node.js + Express + SQLite
- Frontend: React + Vite

Run locally
- Backend: cd backend && npm i && npm run dev (http://localhost:4000)
- Frontend: cd frontend && npm i && npm run dev (http://localhost:5173)

API
- POST /upload (multipart file or JSON {text,country,erp}) -> { uploadId }
- POST /analyze { uploadId, questionnaire } -> report JSON with reportId
- GET /report/:reportId -> stored report JSON
- GET /reports?limit=10 -> recent reports

Scoring Weights
- Data 25%
- Coverage 35%
- Rules 30%
- Posture 10%
- Overall = weighted sum

Checks
- TOTALS_BALANCE, LINE_MATH, DATE_ISO, CURRENCY_ALLOWED, TRN_PRESENT

Notes
- First 200 rows used; preview shows 20; deterministic; persists ≥7 days.

Sample cURL
curl -s -X POST http://localhost:4000/upload -H "Content-Type: application/json" -d '{"text":"[]","country":"UAE","erp":"SAP"}'
curl -s -X POST http://localhost:4000/analyze -H "Content-Type: application/json" -d '{"uploadId":"u_xxx","questionnaire":{"webhooks":true,"sandbox_env":true,"retries":false}}'
curl -s http://localhost:4000/report/r_xxx


