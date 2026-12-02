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
      if (typeof req.body === 'string') {
        bodyText = req.body;
      } else if (req.body && typeof req.body === 'object') {
        bodyText = JSON.stringify(req.body);
      } else {
        const chunks = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        bodyText = Buffer.concat(chunks).toString('utf-8');
      }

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
        return res.status(200).json(parsed);
      } catch {
        // GAS doPost without explicit ContentService output returns 200 HTML after executing script
        const isLoginWall = text.includes('ServiceLogin') || text.includes('accounts.google.com');
        if (isLoginWall) {
          return res.status(401).json({ error: 'GAS requires Google authentication (set deployment access to Anyone)' });
        }
        return res.status(200).json({
          success: true,
          executed: true,
          note: 'GAS doPost executed'
        });
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'GAS proxy error' });
  }
}
