const express = require('express');
const crypto = require('crypto');
const { Readable } = require('stream');

const app = express();
app.use(express.json({ limit: '20mb' }));

const PORT = process.env.PORT || 3000;

// 主密钥：从环境变量 MASTER_KEY 派生（部署到 Vercel 时请设置该环境变量；
// 未设置时用 fallback，仅用于本地调试，不安全）
const MASTER_KEY = crypto
  .createHash('sha256')
  .update(process.env.MASTER_KEY || 'xc-growth-site-bff-local-fallback-key')
  .digest();

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, enc].map((b) => b.toString('base64')).join('.');
}

function decrypt(payload) {
  const parts = String(payload).split('.');
  if (parts.length !== 3) throw new Error('bad payload');
  const iv = Buffer.from(parts[0], 'base64');
  const tag = Buffer.from(parts[1], 'base64');
  const data = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', MASTER_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

// CORS（前端在 WorkBuddy 域名，后端在 Vercel 域名，跨域需放开）
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/health', (req, res) => res.json({ ok: true }));

// 加密 API Key：前端拿到密文后自行保存（后端无状态、不落盘）
app.post('/api/encrypt', (req, res) => {
  const { apiKey } = req.body || {};
  if (!apiKey) return res.status(400).json({ error: 'missing apiKey' });
  res.json({ encrypted: encrypt(apiKey) });
});

// 代理 chat：前端传来密文，后端解密后调用第三方 OpenAI 兼容接口（流式转发）
app.post('/api/chat', async (req, res) => {
  const { encrypted, baseUrl, model, messages } = req.body || {};
  if (!encrypted || !baseUrl || !model) return res.status(400).json({ error: 'missing params' });
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'missing messages' });

  let apiKey;
  try {
    apiKey = decrypt(encrypted);
  } catch (e) {
    return res.status(400).json({ error: 'invalid encrypted key' });
  }

  const upstreamUrl = String(baseUrl).replace(/\/+$/, '') + '/chat/completions';
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages, stream: true }),
    });
  } catch (e) {
    return res.status(502).json({ error: 'upstream_unreachable' });
  }

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '');
    return res.status(upstream.status).json({ error: 'upstream_error', detail: String(text).slice(0, 500) });
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders && res.flushHeaders();

  const nodeStream = Readable.fromWeb(upstream.body);
  nodeStream.pipe(res);
  nodeStream.on('error', () => res.end());
});

// 导出给 Vercel（@vercel/node 会把它作为 serverless handler）
module.exports = app;

// 本地直接运行时才监听端口
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => console.log('BFF listening on port', PORT));
}
