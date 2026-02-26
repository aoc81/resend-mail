import 'dotenv/config';
import express from 'express';
import { Resend } from 'resend';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.static(join(__dirname, 'public')));

const RESEND_ERROR_STATUS = {
  missing_required_field: 422,
  invalid_access: 422,
  invalid_parameter: 422,
  invalid_region: 422,
  invalid_idempotency_key: 400,
  invalid_idempotent_request: 409,
  concurrent_idempotent_requests: 409,
  rate_limit_exceeded: 429,
  missing_api_key: 401,
  invalid_api_Key: 403,
  invalid_from_address: 403,
  validation_error: 403,
  not_found: 404,
  method_not_allowed: 405,
  application_error: 500,
  internal_server_error: 500,
};

function errorStatus(err) {
  return RESEND_ERROR_STATUS[err?.name] || 400;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseAddresses(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((s) => s.trim()).filter(Boolean);
}

function extractEmail(addr) {
  const match = addr.match(/<([^>]+)>/);
  return match ? match[1] : addr;
}

function validateAddresses(addrs, fieldName) {
  for (const a of addrs) {
    const email = extractEmail(a);
    if (!EMAIL_RE.test(email)) {
      return `Invalid email in ${fieldName}: ${email}`;
    }
  }
  return null;
}

function getResend(apiKey) {
  const key = apiKey || process.env.RESEND_API_KEY;
  if (!key) throw new Error('API key required. Set RESEND_API_KEY or provide it in Settings.');
  return new Resend(key);
}

app.post('/api/send', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    const { from, to, subject, html, text, replyTo, cc } = req.body;

    if (!from || !to || !subject) {
      return res.status(422).json({ error: 'From, To, and Subject are required.' });
    }

    const toList = parseAddresses(to);
    const ccList = parseAddresses(cc);
    const replyToList = parseAddresses(replyTo);

    const fromErr = validateAddresses([from], 'From');
    if (fromErr) return res.status(422).json({ error: fromErr });

    const toErr = validateAddresses(toList, 'To');
    if (toErr) return res.status(422).json({ error: toErr });

    if (ccList.length) {
      const ccErr = validateAddresses(ccList, 'CC');
      if (ccErr) return res.status(422).json({ error: ccErr });
    }

    if (!html && !text) {
      return res.status(422).json({ error: 'Provide either an HTML body or plain text (or both).' });
    }

    const resend = getResend(apiKey);

    const payload = {
      from,
      to: toList,
      subject,
      ...(html && { html }),
      ...(text && { text }),
      ...(ccList.length && { cc: ccList }),
      ...(replyToList.length && { replyTo: replyToList }),
    };

    const { data, error } = await resend.emails.send(payload);

    if (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }

    res.json({ success: true, id: data?.id });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to send email' });
  }
});

app.get('/api/emails', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    const limit = req.query.limit ? Math.min(100, Math.max(1, parseInt(req.query.limit, 10))) : 20;
    const after = req.query.after || undefined;

    const resend = getResend(apiKey);
    const qs = new URLSearchParams({ limit: String(limit) });
    if (after) qs.set('after', after);
    const { data, error } = await resend.get('/emails?' + qs.toString());

    if (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }

    res.json(data || { data: [], object: 'list' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to list emails' });
  }
});

// Received emails must be registered before the :id catch-all

app.get('/api/emails/receiving', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    const limit = req.query.limit ? Math.min(100, Math.max(1, parseInt(req.query.limit, 10))) : 20;
    const after = req.query.after || undefined;

    const resend = getResend(apiKey);
    const qs = new URLSearchParams({ limit: String(limit) });
    if (after) qs.set('after', after);
    const { data, error } = await resend.get('/emails/receiving?' + qs.toString());

    if (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }

    res.json(data || { data: [], object: 'list' });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to list received emails' });
  }
});

app.get('/api/emails/receiving/:id', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    const { id } = req.params;

    if (!/^[a-f0-9-]+$/i.test(id)) {
      return res.status(400).json({ error: 'Invalid email ID format.' });
    }

    const resend = getResend(apiKey);
    const { data, error } = await resend.get('/emails/receiving/' + id);

    if (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to retrieve received email' });
  }
});

app.get('/api/emails/:id', async (req, res) => {
  try {
    const apiKey = req.headers['x-api-key'];
    const { id } = req.params;

    if (!/^[a-f0-9-]+$/i.test(id)) {
      return res.status(400).json({ error: 'Invalid email ID format.' });
    }

    const resend = getResend(apiKey);
    const { data, error } = await resend.emails.get(id);

    if (error) {
      return res.status(errorStatus(error)).json({ error: error.message });
    }

    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to retrieve email' });
  }
});

app.get('/api/config', (_req, res) => {
  res.json({
    defaultFrom: process.env.RESEND_DEFAULT_FROM || '',
  });
});

app.get('/api/status', (req, res) => {
  const apiKey = req.headers['x-api-key'] || process.env.RESEND_API_KEY;
  res.json({ configured: !!apiKey });
});

app.listen(PORT, () => {
  console.log(`Mail app running at http://localhost:${PORT}`);
});
