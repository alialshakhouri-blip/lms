// Vercel Serverless Proxy: api/gas-proxy.js
// Forwards GET and POST requests to Google Apps Script Web App without browser CORS restrictions

export const config = {
  maxDuration: 60
};

const GAS_TARGET_URL =
  'https://script.google.com/macros/s/AKfycbw1AAS_JXez0BXZGw0LvH6-h8xZs5tVEHGMdH0Uy3Wn6vIWU6Bp0WmJE6Q1uMkn9QgK/exec';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    if (req.method === 'GET') {
      const group = req.query?.group ? String(req.query.group) : 'ALL';
      const targetUrl = `${GAS_TARGET_URL}?group=${encodeURIComponent(group)}`;
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });

      const text = await upstream.text();
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `GAS GET HTTP ${upstream.status}`, raw: text.slice(0, 300) });
      }
      try {
        const parsed = JSON.parse(text);
        return res.status(200).json(parsed);
      } catch {
        return res.status(502).json({ error: 'GAS GET did not return valid JSON', raw: text.slice(0, 300) });
      }
    }

    if (req.method === 'POST') {
      let bodyText = '';
      let bodySource = 'stream';
      if (Buffer.isBuffer(req.body)) {
        bodyText = req.body.toString('utf-8');
        bodySource = 'buffer';
      } else if (typeof req.body === 'string' && req.body.length > 0) {
        bodyText = req.body;
        bodySource = 'string';
      } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
        bodyText = JSON.stringify(req.body);
        bodySource = 'object';
      }

      if (!bodyText) {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        bodyText = Buffer.concat(chunks).toString('utf-8');
      }

      if (!bodyText || !bodyText.trim()) {
        return res.status(400).json({ error: 'Empty POST body received by gas-proxy', bodySource });
      }

      let parsedAction = '';
      let recordsCount = null;
      try {
        const p = JSON.parse(bodyText);
        parsedAction = p?.action || '';
        if (Array.isArray(p?.records)) recordsCount = p.records.length;
        else if (Array.isArray(p?.targets)) recordsCount = p.targets.length;
      } catch {}

      const upstream = await fetch(GAS_TARGET_URL, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
          'User-Agent': 'Mozilla/5.0'
        },
        body: bodyText
      });

      const text = await upstream.text();
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `GAS POST HTTP ${upstream.status}`, raw: text.slice(0, 300) });
      }

      try {
        const parsed = JSON.parse(text);
        return res.status(200).json({
          ...((parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : { data: parsed }),
          forwardedBytes: Buffer.byteLength(bodyText, 'utf8'),
          parsedAction,
          recordsCount,
          bodySource
        });
      } catch {
        // GAS doPost without explicit ContentService output returns 200 HTML after executing script
        const isLoginWall = text.includes('ServiceLogin') || text.includes('accounts.google.com');
        if (isLoginWall) {
          return res.status(401).json({ error: 'GAS requires Google authentication (set deployment access to Anyone)' });
        }
        const errMatch = text.match(/class="errorMessage"[^>]*>([\s\S]*?)<\/div>/i);
        if (errMatch && errMatch[1] && errMatch[1].trim()) {
          return res.status(502).json({
            error: `GAS script error: ${errMatch[1].replace(/<[^>]+>/g, '').trim()}`,
            forwardedBytes: Buffer.byteLength(bodyText, 'utf8'),
            parsedAction,
            recordsCount,
            bodySource
          });
        }
        return res.status(200).json({
          success: true,
          executed: true,
          noContentOutput: text.includes('لم يعرض شيئًا') || text.includes('did not return anything'),
          forwardedBytes: Buffer.byteLength(bodyText, 'utf8'),
          parsedAction,
          recordsCount,
          bodySource,
          note: 'GAS doPost executed'
        });
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'GAS proxy error' });
  }
}
