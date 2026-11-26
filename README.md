# 个人成长网站 · AI 后端（BFF）

这是一个很小的后端服务，只做一件事：**保管你的大模型 API Key，并代理调用第三方大模型**。

它不存你的日记、笔记等任何个人数据（那些都在 WorkBuddy 云服务里）。

## 它提供什么

| 接口 | 作用 |
|---|---|
| `POST /api/encrypt` | 把你填的 API Key 加密成密文（密文才能安全地存在浏览器里） |
| `POST /api/chat` | 前端把密文 + 问题传来，后端解密后去问大模型，流式返回答案 |
| `GET /health` | 健康检查，确认服务在线 |

## 怎么部署到 Vercel（免费，约 3 分钟）

### 前提

- 有一个 GitHub 账号
- 有一个 Vercel 账号（用 GitHub 登录即可，免费）
- 有一个大模型 Key（如 DeepSeek，注册 https://platform.deepseek.com 后平台会送免费额度）

### 步骤

**第 1 步：把本目录推到 GitHub**

如果你已经在 WorkBuddy 里让 AI 帮你推到了 GitHub，跳过这步。否则：

1. 在 GitHub 上新建一个仓库（名字随意，如 `growth-ai-bff`）；
2. 把本目录（`server-bff/`）里的文件上传到该仓库（可以用 GitHub 网页的「上传文件」，或让 AI 帮你推）。

**第 2 步：在 Vercel 导入并部署**

1. 打开 https://vercel.com ，用 GitHub 登录；
2. 点右上角 **Add New → Project**；
3. 在列表里找到你刚建的 `growth-ai-bff` 仓库，点 **Import**；
4. Vercel 会自动识别为 Node.js 项目（因为目录里有 `vercel.json`），直接点 **Deploy**；
5. 等十几秒，部署完成，会得到一个网址，形如 `https://growth-ai-bff-xxxx.vercel.app`，**这个网址记下来**。

**第 3 步：设置加密主密钥（重要，保护你的 Key）**

1. 在 Vercel 项目页，点顶部 **Settings** → 左侧 **Environment Variables**；
2. 点 **Add**，Name 填 `MASTER_KEY`，Value 填一个长一点的随机字符串（比如一串乱码，越随机越好，可以自己随便敲一长串字母数字）；
3. 保存后，**重新 Deploy 一次**（点顶部的 Deployments，选最新一次，点右侧 ⋯ → Redeploy）让环境变量生效。

> 这个 `MASTER_KEY` 就是用来加密你的 API Key 的「保险柜密码」。它存在 Vercel 的环境变量里，不会出现在任何代码里，谁也看不到。

**第 4 步：回到网站填配置**

1. 打开你的个人成长网站，进入「AI 成长助手」→ 右上角「⚙️ 模型设置」；
2. 依次填：
   - **后端地址**：你在 Vercel 拿到的网址（如 `https://growth-ai-bff-xxxx.vercel.app`）
   - **API 地址**：大模型平台给的地址（DeepSeek 填 `https://api.deepseek.com`）
   - **API Key**：你的大模型 Key
   - **模型名**：模型名称（DeepSeek 填 `deepseek-chat`）
3. 点「保存」，AI 助手就切换到「自定义 Key」模式了。

## 常见大模型的填法

| 平台 | API 地址（Base URL） | 模型名示例 |
|---|---|---|
| DeepSeek | `https://api.deepseek.com` | `deepseek-chat` |
| 通义千问 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 智谱 | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-plus` |
| Kimi | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3` |

## 本地运行（可选，用于调试）

```bash
npm install
npm start
# 监听 http://localhost:3000
```
