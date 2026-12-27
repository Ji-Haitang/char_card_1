/**
 * cors-proxy.js - Cloudflare Worker CORS 代理
 *
 * 部署方式：
 *   1. 安装 wrangler: npm install -g wrangler
 *   2. 登录: wrangler login
 *   3. 部署: wrangler deploy worker/cors-proxy.js --name jxz-cors-proxy
 *   4. 部署成功后，将显示的 Worker URL 填入游戏设置的"CORS 代理地址"
 *
 * 请求格式：
 *   将原 API URL 编码后拼接到代理 URL 的 ?target= 参数
 *   例：https://your-worker.workers.dev?target=https%3A%2F%2Fapi.example.com%2Fv1%2Fchat%2Fcompletions
 *
 * 安全说明：
 *   - API Key 由用户浏览器端持有，通过 Authorization header 透传，Worker 不存储不记录
 *   - target 参数只允许 HTTPS 协议，防止被滥用为开放代理
 */

const ALLOWED_HEADERS = [
  'content-type',
  'authorization',
  'x-api-key',
  'anthropic-version',
  'anthropic-beta',
  'x-goog-api-key',
  'model',
  'accept',
  'mcp-session-id',
  'mcp-protocol-version',
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': ALLOWED_HEADERS.join(', '),
  'Access-Control-Expose-Headers': 'mcp-session-id',
  'Access-Control-Max-Age': '86400',
};

// 只读取小型 JSON 错误里的诊断字段，原文、请求参数和上游响应头都不发给页面。
async function fishFailureCode(response) {
  if (![400, 404, 422].includes(response.status)) return null;
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) return null;
  if (!response.body) return null;

  const reader = response.body.getReader();
  const timer = setTimeout(() => reader.cancel().catch(() => {}), 1200);
  try {
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8192) return null;
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    const detail = body?.detail ?? body?.error ?? body?.message;
    const item = Array.isArray(detail) ? detail[0] : detail;
    const message = typeof item === 'string' ? item : item?.msg ?? item?.message;
    if (typeof message === 'string' && /\breference(?:_id)?\s+(?:was\s+|is\s+)?not found\b/i.test(message)) {
      return 'missing-reference';
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Recording links grant access to audio. Keep them out of the Worker URL and error responses.
const AUDIO_ORIGINS = new Set(['https://platform.r2.fish.audio', 'https://cdn.fish.audio']);
const MAX_AUDIO = 16 * 1024 * 1024;
async function fishRecording(request) {
  const headers = { ...CORS_HEADERS, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
  const error = status => new Response(null, {status, headers});
  if (request.method !== 'POST') return error(405);
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return error(415);
  if (!request.body) return error(400);
  const reader = request.body.getReader();
  let url;
  try {
    const data = new Uint8Array(16384);
    let n = 0;
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      if (n + value.byteLength > data.length) return error(413);
      data.set(value, n);
      n += value.byteLength;
    }
    const input = JSON.parse(new TextDecoder().decode(data.subarray(0, n)));
    if (typeof input?.url !== 'string') return error(400);
    url = new URL(input.url);
  } catch (_) { return error(400); }
  finally { reader.cancel().catch(() => {}); }
  if (url.protocol !== 'https:' || !AUDIO_ORIGINS.has(url.origin) || url.username || url.password || url.hash) return error(403);
  if (request.signal.aborted) return error(499);
  let audio;
  try {
    // Deliberately build a fresh anonymous GET. No Authorization, cookies or MCP session.
    audio = await fetch(url.href, {method:'GET', redirect:'manual', signal:request.signal, cache:'no-store'});
  } catch (_) { return error(request.signal.aborted ? 499 : 502); }
  const type = audio.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const tooLarge = Number(audio.headers.get('content-length')) > MAX_AUDIO;
  if (audio.redirected || audio.status !== 200 || !audio.body || tooLarge ||
      (type && !type.startsWith('audio/') && type !== 'application/octet-stream' && type !== 'binary/octet-stream')) {
    audio.body?.cancel().catch(() => {});
    return error(tooLarge ? 413 : audio.status >= 400 ? audio.status : 502);
  }
  const stream = audio.body.getReader();
  let size = 0;
  const body = new ReadableStream({
    async pull(controller) {
      const {value, done} = await stream.read();
      if (done) return controller.close();
      size += value.byteLength;
      if (size > MAX_AUDIO) {
        controller.error(new Error('Recording too large'));
        return stream.cancel();
      }
      controller.enqueue(value);
    },
    cancel() { return stream.cancel(); },
  });
  return new Response(body, {headers:{...headers, 'Content-Type':type || 'application/octet-stream'}});
}

export default {
  async fetch(request, env, ctx) {
    // 处理 OPTIONS 预检请求
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS,
      });
    }

    const url = new URL(request.url);
    if (url.pathname === '/_fish/audio') return fishRecording(request);
    const target = url.searchParams.get('target');

    // 参数校验
    if (!target) {
      return new Response(JSON.stringify({ error: 'Missing ?target= parameter' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 安全校验：只允许 HTTPS 目标
    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch (e) {
      return new Response(JSON.stringify({ error: 'Invalid target URL' }), {
        status: 400,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (targetUrl.protocol !== 'https:') {
      return new Response(JSON.stringify({ error: 'Only HTTPS targets are allowed' }), {
        status: 403,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const isMcp = targetUrl.href === 'https://api.fish.audio/mcp';
    const mcpHeaders = {
      ...CORS_HEADERS,
      'Access-Control-Expose-Headers': 'mcp-session-id, retry-after, x-jxz-mcp-source',
      'Cache-Control': 'no-store',
      'X-JXZ-MCP-Source': 'relay',
    };
    function mcpError(status, source = 'relay', retryAfter = null) {
      const headers = new Headers(mcpHeaders);
      headers.set('X-JXZ-MCP-Source', source);
      if (retryAfter) headers.set('Retry-After', retryAfter);
      return new Response(null, {status, headers});
    }
    if (isMcp && request.method !== 'POST') return mcpError(405);
    // Do not forward unrelated API credentials to the account endpoint.
    const forwardHeaders = new Headers();
    const allowed = isMcp ? ['authorization', 'accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version'] : ALLOWED_HEADERS;
    for (const key of allowed) {
      const val = request.headers.get(key);
      if (val) forwardHeaders.set(key, val);
    }

    const isFishSpeech=targetUrl.origin==='https://api.fish.audio'&&targetUrl.pathname==='/v1/tts';
    let upstreamResponse;
    function speechError(status, message, code) {
      if (upstreamResponse?.body && !upstreamResponse.body.locked) {
        upstreamResponse.body.cancel().catch(() => {});
      }
      const body = { error: message };
      if (code) body.code = code;
      return new Response(JSON.stringify(body), {
        status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }
    if(isFishSpeech&&request.signal.aborted)return speechError(499,'Speech request cancelled');
    // 转发请求
    try {
      upstreamResponse = await fetch(targetUrl.toString(), {
        method: request.method,
        headers: forwardHeaders,
        body: request.method !== 'GET' && request.method !== 'HEAD' ? request.body : undefined,
        // 保持流式传输
        duplex: 'half',
        ...(isFishSpeech || isMcp ? {redirect:'manual',signal:request.signal} : {}),
      });
    } catch (e) {
      if (isMcp) return mcpError(request.signal.aborted ? 499 : 502);
      if(isFishSpeech)return speechError(request.signal.aborted?499:502,request.signal.aborted?'Speech request cancelled':'Speech upstream request failed');
      return new Response(JSON.stringify({ error: 'Upstream request failed: ' + e.message }), {
        status: 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (isMcp) {
      const { status, headers, body, redirected } = upstreamResponse;
      if (redirected || !upstreamResponse.ok) {
        body?.cancel().catch(() => {});
        if (redirected || (status >= 300 && status < 400)) return mcpError(502);
        return mcpError(status, 'upstream', headers.get('retry-after'));
      }
      const outgoing = new Headers(mcpHeaders);
      outgoing.set('X-JXZ-MCP-Source', 'upstream');
      for (const name of ['content-type', 'mcp-session-id']) {
        if (headers.has(name)) outgoing.set(name, headers.get(name));
      }
      return new Response(body, {status, headers:outgoing});
    }
    if(isFishSpeech){
      if(request.signal.aborted)return speechError(499,'Speech request cancelled');
      if(upstreamResponse.redirected||(upstreamResponse.status>=300&&upstreamResponse.status<400))return speechError(502,'Speech upstream redirect refused');
      if (!upstreamResponse.ok) {
        const code = await fishFailureCode(upstreamResponse);
        return speechError(upstreamResponse.status, 'Speech upstream returned an error', code);
      }
    }
    // 构建响应头：透传上游响应头 + 添加 CORS 头
    const responseHeaders = new Headers(upstreamResponse.headers);
    for (const [key, val] of Object.entries(CORS_HEADERS)) {
      responseHeaders.set(key, val);
    }

    // 流式透传响应体（不缓冲，支持 SSE 流式输出）
    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  },
};
