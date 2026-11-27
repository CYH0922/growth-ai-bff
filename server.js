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

// 管理员默认 Key（访客零配置时使用）
const DEFAULT_API_KEY = process.env.DEFAULT_API_KEY || '';
const DEFAULT_BASE_URL = process.env.DEFAULT_BASE_URL || '';
const DEFAULT_MODEL = process.env.DEFAULT_MODEL || '';
// 默认总配额（token 数），访客用默认 Key 时的免费额度
const DEFAULT_QUOTA = parseInt(process.env.DEFAULT_QUOTA || '500000', 10);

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

// 状态：返回默认 Key 是否配置 + 总配额（前端据此显示剩余额度）
app.get('/api/status', (req, res) => {
  res.json({
    defaultConfigured: !!(DEFAULT_API_KEY && DEFAULT_BASE_URL && DEFAULT_MODEL),
    defaultModel: DEFAULT_MODEL || '',
    quota: DEFAULT_QUOTA,
  });
});

// 加密 API Key：前端拿到密文后自行保存（后端无状态、不落盘）
app.post('/api/encrypt', (req, res) => {
  const { apiKey } = req.body || {};
  if (!apiKey) return res.status(400).json({ error: 'missing apiKey' });
  res.json({ encrypted: encrypt(apiKey) });
});

// 查询余额：用「用户自己的 Key」或「默认 Key」去查账户剩余额度
// 仅对支持 /user/balance 接口的服务（如 DeepSeek）有效
app.post('/api/balance', async (req, res) => {
  const { encrypted, baseUrl } = req.body || {};

  let apiKey;
  let useBaseUrl;

  if (encrypted) {
    try {
      apiKey = decrypt(encrypted);
    } catch (e) {
      return res.status(400).json({ error: 'invalid encrypted key' });
    }
    useBaseUrl = String(baseUrl || '').trim();
    if (!useBaseUrl) return res.status(400).json({ error: 'missing baseUrl' });
  } else if (DEFAULT_API_KEY && DEFAULT_BASE_URL) {
    apiKey = DEFAULT_API_KEY;
    useBaseUrl = DEFAULT_BASE_URL;
  } else {
    return res.status(400).json({ error: 'no_key' });
  }

  const balanceUrl = useBaseUrl.replace(/\/+$/, '') + '/user/balance';
  try {
    const upstream = await fetch(balanceUrl, {
      headers: { Authorization: 'Bearer ' + apiKey },
    });
    if (!upstream.ok) {
      let detail = '';
      try {
        const text = await upstream.text();
        try {
          const j = JSON.parse(text);
          detail = (j.error && (j.error.message || j.error.type)) || text;
        } catch (e) { detail = text; }
      } catch (e) { detail = ''; }
      return res.status(upstream.status).json({ error: 'balance_fetch_failed', detail: String(detail).slice(0, 300) });
    }
    const data = await upstream.json();
    // DeepSeek 返回：{ is_available, balance_infos: [{ currency, total_balance, granted_balance, topped_up_balance }] }
    res.json(data);
  } catch (e) {
    return res.status(502).json({ error: 'balance_unreachable' });
  }
});

// 代理 chat：
// - 前端传 encrypted → 解密用「用户自己的 Key」
// - 前端不传 encrypted → 用「管理员默认 Key」（访客零配置）
app.post('/api/chat', async (req, res) => {
  const { encrypted, baseUrl, model, messages } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'missing messages' });

  let apiKey;
  let useBaseUrl;
  let useModel;

  if (encrypted) {
    try {
      apiKey = decrypt(encrypted);
    } catch (e) {
      return res.status(400).json({ error: 'invalid encrypted key' });
    }
    useBaseUrl = String(baseUrl || '').trim();
    useModel = String(model || '').trim();
    if (!useBaseUrl || !useModel) return res.status(400).json({ error: 'missing params' });
  } else {
    if (!DEFAULT_API_KEY || !DEFAULT_BASE_URL || !DEFAULT_MODEL) {
      return res.status(400).json({ error: 'no_default_key' });
    }
    apiKey = DEFAULT_API_KEY;
    useBaseUrl = DEFAULT_BASE_URL;
    useModel = DEFAULT_MODEL;
  }

  const upstreamUrl = useBaseUrl.replace(/\/+$/, '') + '/chat/completions';
  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model: useModel, messages, stream: true, stream_options: { include_usage: true } }),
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
