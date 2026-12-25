'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';
const APP_USER = process.env.STANDBY_APP_USER || '';
const APP_PASSWORD = process.env.STANDBY_APP_PASSWORD || '';
const PRODUCTION = process.env.NODE_ENV === 'production';
const AIRPORT_CODES = new Set([
  'ADL','AMS','ANC','ANU','ATH','ATL','ASE','AUA','AVL','AKL','BGI','BNA','BER','BIL','BNE','BOG','BOS','BRU','BTV','BUF','BWI','BZE','CHC','CHS','CLE','CLT','CMH','CUN','CUR','CVG','CNY','CPT','DCA','DEN','DFW','DRO','DTW','DUB','DXB','EGE','EDI','EWR','EZE','FAI','FAT','FCA','FLL','FRA','GDL','GEG','GIG','GJT','GSP','GRR','GUA','GVA','HKG','HNL','IAD','IAH','ICN','IND','JAC','JAX','JNB','KIX','KOA','LAS','LAX','LHR','LIR','LIH','LIM','LIS','MCI','MCO','MEM','MEL','MEX','MIA','MKE','MNL','MRY','MSO','MSP','MTJ','MUC','MYR','NAS','NRT','MSY','ORD','OGG','OKC','OMA','ORF','PBI','PDX','PHL','PHX','PIT','PWM','PSP','PUJ','RDU','RDM','RNO','RSW','SAN','SAT','SAV','SBP','SBA','SCL','SEA','SFO','SJC','SJD','SJO','SLC','SMF','SIN','STL','SRQ','SYD','TPA','TUS','TYS','YVR','YYC','YYZ','YUL','YHZ','ZRH'
]);

let adapter = null;
let adapterLoadError = null;
const adapterPath = process.env.UA_ADAPTER_MODULE;
if (adapterPath) {
  try {
    const resolved = path.isAbsolute(adapterPath) ? adapterPath : path.resolve(ROOT, adapterPath);
    adapter = require(resolved);
    if (typeof adapter.searchStandby !== 'function' || typeof adapter.getStatus !== 'function') {
      throw new Error('Adapter must export getStatus() and searchStandby(request).');
    }
  } catch (err) {
    adapterLoadError = err.message;
  }
}

function send(res, status, payload, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(payload));
}
function readJson(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = ''; let bytes = 0;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) { reject(new Error('Request body too large.')); req.destroy(); return; }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch (_) { reject(new Error('Request body must be valid JSON.')); }
    });
    req.on('error', reject);
  });
}
function validateRequest(q) {
  if (q.carrier !== 'UA') return 'Only United Airlines (UA) searches are permitted.';
  if (!['flights','top30'].includes(q.searchMode)) return 'Invalid search mode.';
  for (const field of ['origins','destinations']) {
    if (!Array.isArray(q[field])) return `${field} must be an array.`;
    if (q[field].some(code => !AIRPORT_CODES.has(code))) return `${field} contains an airport outside the permitted list.`;
  }
  if (q.searchMode === 'flights' && (!q.origins.length || !q.destinations.length)) return 'Select at least one origin and destination.';
  if (!['one-way','round-trip'].includes(q.tripType)) return 'Invalid trip type.';
  if (!Array.isArray(q.allowedStops) || !q.allowedStops.length || q.allowedStops.some(n => ![0,1,2].includes(n))) return 'Select nonstop, 1-stop, and/or 2-stop routing.';
  if (!q.passenger || !Number.isInteger(q.passenger.partySize) || q.passenger.partySize < 1 || q.passenger.partySize > 9) return 'Party size must be from 1 to 9.';
  if (!['personal','vacation'].includes(q.passenger.passType)) return 'Pass type must be personal or vacation.';
  if (typeof q.passenger.accompaniedByUnitedEmployee !== 'boolean') return 'Employee accompaniment selection is required.';
  if (!q.outbound?.departure?.date || !q.outbound?.departure?.time || !q.outbound?.arrival?.date || !q.outbound?.arrival?.time) return 'Outbound departure and arrival date/time are required.';
  if (q.tripType === 'round-trip' && (!q.return?.departure?.date || !q.return?.departure?.time || !q.return?.arrival?.date || !q.return?.arrival?.time)) return 'Return departure and arrival date/time are required.';
  if (q.airportUniverse !== 'provided-list-only') return 'Airport universe must be restricted to the supplied airport list.';
  return null;
}
function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({ '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml' })[ext] || 'application/octet-stream';
}
function safeEqual(a, b) {
  const crypto = require('crypto');
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function authorized(req) {
  if (!APP_USER || !APP_PASSWORD) return !PRODUCTION;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  let decoded;
  try { decoded = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch (_) { return false; }
  const split = decoded.indexOf(':');
  if (split < 0) return false;
  return safeEqual(decoded.slice(0, split), APP_USER) && safeEqual(decoded.slice(split + 1), APP_PASSWORD);
}
async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (PRODUCTION && (!APP_USER || !APP_PASSWORD)) {
    return send(res, 503, { error:'App authentication is not configured. Set STANDBY_APP_USER and STANDBY_APP_PASSWORD in the hosting environment.' });
  }
  if (!authorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate':'Basic realm="United Standby Planner", charset="UTF-8"', 'Cache-Control':'no-store' });
    return res.end('Authentication required.');
  }
  if (url.pathname === '/api/status' && req.method === 'GET') {
    if (adapterLoadError) return send(res, 500, { connected:false, message:'United adapter failed to load: ' + adapterLoadError });
    if (!adapter) return send(res, 200, { connected:false, sourceName:'United Flying Together / employee travel', message:'No approved United adapter is configured. Add a server-side provider adapter and restart the app. United credentials must never be placed in browser code or chat.' });
    try {
      const status = await adapter.getStatus();
      return send(res, 200, { connected:!!status?.connected, sourceName:status?.sourceName || 'United employee-travel source', message:status?.message || '' });
    } catch (err) {
      return send(res, 200, { connected:false, sourceName:'United employee-travel source', message:'Adapter status check failed: ' + err.message });
    }
  }
  if (url.pathname === '/api/standby/search' && req.method === 'POST') {
    if (!adapter) return send(res, 503, { code:'SOURCE_NOT_CONFIGURED', message:'Live United availability cannot be retrieved yet. Configure an authorized provider adapter on this server; this app will not substitute estimates or demo data.' });
    let query;
    try { query = await readJson(req); } catch (err) { return send(res, 400, { code:'INVALID_REQUEST', message:err.message }); }
    const validation = validateRequest(query);
    if (validation) return send(res, 400, { code:'INVALID_FILTERS', message:validation });
    try {
      const result = await adapter.searchStandby(query);
      if (!result || !Array.isArray(result.routes)) return send(res, 502, { code:'INVALID_PROVIDER_RESPONSE', message:'Provider response must contain a routes array.' });
      // Re-enforce carrier and airport scope on returned segments; do not expose non-UA or out-of-scope flights.
      for (const route of result.routes) {
        for (const journey of (route.journeys || [])) {
          for (const segment of (journey.segments || [])) {
            const carrier = segment.carrier;
            const from = segment.origin?.code || segment.from;
            const to = segment.destination?.code || segment.to;
            if (carrier !== 'UA' || !AIRPORT_CODES.has(from) || !AIRPORT_CODES.has(to)) {
              return send(res, 502, { code:'OUT_OF_SCOPE_PROVIDER_DATA', message:'Provider returned a non-United segment or an airport outside the approved list; result was blocked.' });
            }
          }
        }
      }
      return send(res, 200, result, { 'X-Content-Type-Options':'nosniff' });
    } catch (err) {
      return send(res, 502, { code:'UNITED_SOURCE_ERROR', message:'United provider request failed: ' + err.message });
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error:'Method not allowed.' });
  let requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const file = path.resolve(PUBLIC, '.' + requested);
  if (!file.startsWith(PUBLIC + path.sep) && file !== path.join(PUBLIC,'index.html')) return send(res, 403, { error:'Forbidden.' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error:'Not found.' });
    res.writeHead(200, { 'Content-Type':contentType(file), 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer' });
    if (req.method === 'HEAD') return res.end();
    res.end(data);
  });
}
http.createServer((req,res)=>handle(req,res).catch(err=>send(res,500,{error:'Internal server error.',message:err.message}))).listen(PORT, HOST, () => {
  console.log(`United Standby Planner running at http://${HOST}:${PORT}`);
  console.log(adapter ? 'United adapter loaded.' : 'United adapter NOT configured; live data remains disabled.');
});
