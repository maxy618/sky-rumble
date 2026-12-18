#!/usr/bin/env node
// VLM MCP server — visual QA reviewer on OpenRouter (nvidia/nemotron-3.5-super-vl).
// Protocol: MCP stdio (newline-delimited JSON-RPC 2.0). No npm deps.
//
// Key resolution (first match wins), the key is NEVER written to logs/stdout/files it isn't already in:
//   1. env OPENROUTER_API_KEY
//   2. env VLM_KEY_FILE (a text file whose first line is the key)
//   3. C:/Users/maxim/Desktop/api.txt  (default per owner)
//
// Tools:
//   vlm_ping          {}                               -> reachability + latency, no key material in output
//   vlm_review_images { paths, prompt?, mode? }         -> strict QA verdict per image or combined
//   vlm_review_video  { path, prompt?, mime_type? }    -> strict QA verdict on a video (webm/mp4)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..'); // repo root for relative paths
const LOG_FILE = path.join(__dirname, 'vlm.log');
const DEFAULT_MODEL = process.env.VLM_MODEL || 'nvidia/nemotron-3.5-super-vl';
const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 48 * 1024 * 1024;
const MAX_IMAGES_PER_REQUEST = 10;

const log = (line) => {
  try {
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* logging must never kill the server */
  }
};

function readKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  const candidates = [
    process.env.VLM_KEY_FILE,
    'C:/Users/maxim/Desktop/api.txt',
    path.join(process.env.USERPROFILE || '', 'Desktop', 'api.txt'),
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const key = fs.readFileSync(c, 'utf8').trim().split(/\r?\n/)[0].trim();
      if (key) {
        log(`key loaded from ${c} (len ${key.length})`);
        return key;
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

function resolveInput(p) {
  const abs = path.isAbsolute(p) ? p : path.join(ROOT, p);
  if (!fs.existsSync(abs)) throw new Error(`File not found: ${p} (resolved ${abs})`);
  return abs;
}

function toDataUrl(abs, kind) {
  const buf = fs.readFileSync(abs);
  const cap = kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (buf.length > cap) throw new Error(`File too large (${(buf.length / 1048576).toFixed(1)} MB > ${(cap / 1048576).toFixed(0)} MB): ${abs}`);
  const mime = MIME_BY_EXT[path.extname(abs).toLowerCase()] || (kind === 'video' ? 'video/webm' : 'image/png');
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const DEFAULT_QA_PROMPT = `You are a merciless visual QA reviewer for "Sky Rumble", a stylized toy low-poly WW2 aviation combat game.
Inspect the attached in-game frame(s) and report EVERY defect you can actually see:
- detached, floating or misaligned parts (flaps, ailerons, rudders, propellers, wheels, turrets, barrels)
- propellers with a wrong number of blades, or blades that look clipped/inside-out
- geometry intersecting/clipping through itself, other objects or the ground; objects sunk into terrain
- holes in meshes, inverted/inside-out faces, z-fighting, missing shadows
- floating markers/lines above the ground, seams in the runway or terrain
- UI problems: overlapping or unreadable elements, reticles/crosshairs not centered when they should be,
  elements cut off by screen edges, wrong or garbled text
Also judge the overall look (proportions, lighting, composition) and note anything that seems wrong for a WW2 aircraft/vehicle.
Be specific about WHERE each defect is (screen region + what object). Do not invent defects you cannot see.
If everything looks correct, say so explicitly.
End your reply with a final line exactly "VERDICT: PASS" or "VERDICT: FAIL".`;

async function callOpenRouter(apiKey, model, content, { retries = 1 } = {}) {
  const body = JSON.stringify({
    model,
    messages: [
      { role: 'system', content: 'You are a precise, factual visual QA engine. You only report what you actually see.' },
      { role: 'user', content },
    ],
    max_tokens: 1400,
    temperature: 0.2,
  });
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180000);
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://github.com/maxy618/sky-rumble',
          'X-Title': 'sky-rumble-vlm-qa',
        },
        body,
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        const errText = await res.text().catch(() => '');
        if (attempt < retries) {
          log(`HTTP ${res.status}, retrying once...`);
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
        throw new Error(`VLM upstream error HTTP ${res.status}: ${errText.slice(0, 300)}`);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 401 || res.status === 403) throw new Error('VLM auth failed (invalid key) — check the OpenRouter key file');
        throw new Error(`VLM error HTTP ${res.status}: ${errText.slice(0, 300)}`);
      }
      const json = await res.json();
      const text = json?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text) throw new Error(`VLM returned no text: ${JSON.stringify(json).slice(0, 300)}`);
      return text;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('VLM request timed out after 180 s');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('VLM unreachable');
}

// ---- tool implementations -------------------------------------------------

async function vlmPing(args) {
  const key = readKey();
  if (!key) {
    return { isError: true, text: 'VLM NOT READY: no OpenRouter key. Set OPENROUTER_API_KEY or VLM_KEY_FILE or create C:/Users/maxim/Desktop/api.txt' };
  }
  const model = args?.model || DEFAULT_MODEL;
  const t0 = Date.now();
  try {
    const reply = await callOpenRouter(key, model, [{ type: 'text', text: 'Reply with the single word: READY' }], { retries: 0 });
    return { isError: false, text: `VLM READY · model ${model} · latency ${Date.now() - t0} ms · reply: ${reply.trim().slice(0, 60)}` };
  } catch (e) {
    return { isError: true, text: `VLM PING FAILED · model ${model}: ${e.message}` };
  }
}

async function vlmReviewImages(args) {
  const key = readKey();
  if (!key) return { isError: true, text: 'VLM NOT READY: no OpenRouter key found (see vlm_ping).' };
  const model = args?.model || DEFAULT_MODEL;
  const prompt = (typeof args?.prompt === 'string' && args.prompt.trim()) || DEFAULT_QA_PROMPT;
  let paths = Array.isArray(args?.paths) ? args.paths : typeof args?.paths === 'string' ? [args.paths] : [];
  paths = paths.flat();
  if (!paths.length) return { isError: true, text: 'vlm_review_images: provide "paths" (string or string[])' };
  if (paths.length > 40) return { isError: true, text: `vlm_review_images: too many images (${paths.length}), max 40` };
  const mode = args?.mode === 'each' ? 'each' : 'combined';

  const groups = [];
  if (mode === 'each') {
    for (const p of paths) groups.push([p]);
  } else {
    for (let i = 0; i < paths.length; i += MAX_IMAGES_PER_REQUEST) groups.push(paths.slice(i, i + MAX_IMAGES_PER_REQUEST));
  }

  const out = [];
  for (const group of groups) {
    const content = [{ type: 'text', text: prompt }];
    const label = [];
    for (const p of group) {
      const abs = resolveInput(p);
      label.push(path.basename(abs));
      content.push({ type: 'text', text: `Image file: ${path.basename(abs)}` });
      content.push({ type: 'image_url', image_url: { url: toDataUrl(abs, 'image') } });
    }
    log(`review_images model=${model} files=${label.join(',')} mode=${mode}`);
    const reply = await callOpenRouter(key, model, content);
    out.push(`=== ${label.join(' + ')} ===\n${reply.trim()}`);
  }
  return { isError: false, text: out.join('\n\n') };
}

let workingVideoShape = null; // cache: 'video_url' | 'file'

async function vlmReviewVideo(args) {
  const key = readKey();
  if (!key) return { isError: true, text: 'VLM NOT READY: no OpenRouter key found (see vlm_ping).' };
  const model = args?.model || DEFAULT_MODEL;
  const prompt = (typeof args?.prompt === 'string' && args.prompt.trim()) || DEFAULT_QA_PROMPT;
  if (!args?.path) return { isError: true, text: 'vlm_review_video: provide "path" to a video file (webm/mp4)' };
  const abs = resolveInput(args.path);
  const dataUrl = toDataUrl(abs, 'video');

  const shapes = [
    {
      name: 'video_url',
      item: { type: 'video_url', video_url: { url: dataUrl } },
    },
    {
      name: 'file',
      item: { type: 'file', file: { filename: path.basename(abs), file_data: dataUrl } },
    },
  ];
  const ordered = workingVideoShape
    ? [shapes.find((s) => s.name === workingVideoShape), ...shapes.filter((s) => s.name !== workingVideoShape)]
    : shapes;

  const errors = [];
  for (const shape of ordered.filter(Boolean)) {
    try {
      const content = [
        { type: 'text', text: prompt },
        { type: 'text', text: `Video file: ${path.basename(abs)}` },
        shape.item,
      ];
      log(`review_video model=${model} file=${path.basename(abs)} shape=${shape.name} bytes=${fs.statSync(abs).size}`);
      const reply = await callOpenRouter(key, model, content, { retries: 0 });
      workingVideoShape = shape.name;
      return { isError: false, text: `=== ${path.basename(abs)} (shape: ${shape.name}) ===\n${reply.trim()}` };
    } catch (e) {
      errors.push(`${shape.name}: ${e.message}`);
      log(`video shape ${shape.name} failed: ${e.message}`);
    }
  }
  return {
    isError: true,
    text: `VLM video review failed for ${path.basename(abs)}. Tried shapes:\n${errors.join('\n')}\n` +
      'Fallback: record frames instead (Playwright screenshots at intervals) and use vlm_review_images.',
  };
}

const TOOLS = [
  {
    name: 'vlm_ping',
    description:
      'Check that the VLM visual-QA backend (OpenRouter / nvidia/nemotron-3.5-super-vl) is reachable with the configured key. Returns READY + latency or the reason it failed. Never exposes key material.',
    inputSchema: { type: 'object', properties: { model: { type: 'string', description: 'Optional OpenRouter model override' } } },
  },
  {
    name: 'vlm_review_images',
    description:
      'Send game screenshots (paths relative to repo root or absolute) to the vision model for a strict visual QA review (detached parts, clipping, holes, UI defects, off-center reticles...). mode="combined" (default, up to 10 per request) or "each" (one verdict per image). Returns per-image verdicts ending in VERDICT: PASS/FAIL.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Image file paths (repo-relative or absolute)' },
        prompt: { type: 'string', description: 'Optional custom review instructions' },
        mode: { type: 'string', enum: ['combined', 'each'], description: 'combined (default) or each' },
        model: { type: 'string', description: 'Optional OpenRouter model override' },
      },
      required: ['paths'],
    },
  },
  {
    name: 'vlm_review_video',
    description:
      'Send a game video (webm/mp4, e.g. a Playwright recording of an orbit around an aircraft model) to the vision model for a strict visual QA review. Returns the verdict or a clear failure reason.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Video file path (repo-relative or absolute)' },
        prompt: { type: 'string', description: 'Optional custom review instructions' },
        mime_type: { type: 'string', description: 'Optional mime hint, default from extension' },
        model: { type: 'string', description: 'Optional OpenRouter model override' },
      },
      required: ['path'],
    },
  },
];

const implementations = {
  vlm_ping: vlmPing,
  vlm_review_images: vlmReviewImages,
  vlm_review_video: vlmReviewVideo,
};

// ---- MCP stdio plumbing ----------------------------------------------------

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

async function handleMessage(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const { id, method, params } = msg;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'vlm', title: 'VLM Visual QA (OpenRouter/Nemotron)', version: '1.0.0' },
      },
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }
  if (method === 'tools/call') {
    const name = params?.name;
    const impl = implementations[name];
    if (!impl) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${name}` } });
      return;
    }
    try {
      const out = await impl(params?.arguments || {});
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: out.text }], isError: !!out.isError } });
    } catch (e) {
      log(`tool ${name} crashed: ${e.message}`);
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: `VLM tool error: ${e.message}` }], isError: true },
      });
    }
    return;
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
}

process.stdin.on('error', () => {});
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    void handleMessage(msg);
  } catch {
    log(`non-JSON line ignored (${trimmed.slice(0, 80)})`);
  }
});
log('VLM MCP server started');
