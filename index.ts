#!/usr/bin/env bun
// AI image generation CLI - right-click any image, pick your settings, describe what you want.
//
// Non-interactive:
//   img-remix <image> --prompt "..." [--variations 1] [--aspect auto] [--size auto]

import { select, input } from '@inquirer/prompts';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, extname, basename, dirname, resolve } from 'path';
import { configDotenv } from 'dotenv';
import { openPath } from './open';
import { fetchModelIdsToTry } from './models';

const API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const SEP     = '  ' + '\u2500'.repeat(58);

const VALID_ASPECTS = new Set([
  'auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9',
]);
const VALID_SIZES = new Set(['auto', '1K', '2K', '4K']);

type GenCfg = {
  variations: number;
  aspectRatio: string;
  imageSize: string;
};

function parseCli(argv: string[]): {
  imagePath: string;
  prompt: string | null;
  variations: number;
  aspect: string;
  imageSize: string;
} {
  let prompt: string | null = null;
  let variations = 1;
  let aspect = 'auto';
  let imageSize = 'auto';
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--prompt') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('-')) {
        console.error('\n  ERROR: --prompt requires a value.\n');
        process.exit(1);
      }
      prompt = v;
      continue;
    }
    if (a === '--variations') {
      const raw = argv[++i];
      const n = parseInt(raw ?? '', 10);
      if (!Number.isFinite(n) || n < 1 || n > 4) {
        console.error('\n  ERROR: --variations must be 1, 2, 3, or 4.\n');
        process.exit(1);
      }
      variations = n;
      continue;
    }
    if (a === '--aspect') {
      const v = argv[++i] ?? 'auto';
      if (!VALID_ASPECTS.has(v)) {
        console.error(`\n  ERROR: Invalid --aspect "${v}".\n`);
        process.exit(1);
      }
      aspect = v;
      continue;
    }
    if (a === '--size') {
      const v = argv[++i] ?? 'auto';
      if (!VALID_SIZES.has(v)) {
        console.error(`\n  ERROR: Invalid --size "${v}".\n`);
        process.exit(1);
      }
      imageSize = v;
      continue;
    }
    if (a.startsWith('-')) {
      console.error(`\n  ERROR: Unknown option: ${a}\n`);
      process.exit(1);
    }
    positionals.push(a);
  }

  const imagePath = positionals[0] ?? '';
  return { imagePath, prompt, variations, aspect, imageSize };
}

// ---------------------------------------------------------------------------
// Load .env beside this entry point, even when launched from another directory.
// ---------------------------------------------------------------------------

configDotenv({ path: join(import.meta.dirname, '.env'), quiet: true });

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('\n  ERROR: OPENROUTER_API_KEY is not set.');
  console.error('  Add it to .env in the repo root.\n');
  process.exit(1);
}

const { imagePath: rawImage, prompt: batchPrompt, variations: batchVariations, aspect: batchAspect, imageSize: batchSize } =
  parseCli(process.argv.slice(2));

if (!rawImage || !existsSync(rawImage)) {
  console.error(`\n  ERROR: File not found: ${rawImage || '(no path given)'}\n`);
  process.exit(1);
}

if (batchPrompt !== null && !batchPrompt.trim()) {
  console.error('\n  ERROR: --prompt must not be empty.\n');
  process.exit(1);
}

const imagePath = resolve(rawImage);
const imageDir  = dirname(imagePath);
const imageName = basename(imagePath, extname(imagePath));
const imageExt  = extname(imagePath).toLowerCase();

const mimeMap: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png',  '.webp': 'image/webp',
  '.gif': 'image/gif',  '.bmp':  'image/bmp',
};
const mimeType = mimeMap[imageExt] ?? 'image/jpeg';

// The newest Google image model first, then the ones to fall back to.
const MODELS = await fetchModelIdsToTry();

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

console.log('');
console.log('\x1b[36m  IMG REMIX\x1b[0m');
console.log(SEP);
console.log(`  Input : ${imageName}${imageExt}`);
console.log(`\x1b[90m  Dir   : ${imageDir}\x1b[0m`);
console.log(`\x1b[90m  Model : ${MODELS[0]}\x1b[0m`);
console.log(SEP);
console.log('');

// Ctrl+C during setup should exit cleanly
process.on('uncaughtException', (err: Error & { name?: string }) => {
  if (err.name === 'ExitPromptError') { console.log('\n  Bye.\n'); process.exit(0); }
  throw err;
});

let cfg: GenCfg;

if (batchPrompt !== null) {
  cfg = {
    variations: batchVariations,
    aspectRatio: batchAspect,
    imageSize: batchSize,
  };
} else {
  const variationsStr = await select({
    message: 'Variations per prompt',
    default: '1',
    choices: [
      { name: '1  (single)',           value: '1' },
      { name: '2  (two variations)',   value: '2' },
      { name: '3  (three variations)', value: '3' },
      { name: '4  (four variations)',  value: '4' },
    ],
  });

  const aspectRatio = await select({
    message: 'Aspect ratio',
    default: 'auto',
    choices: [
      { name: 'auto    (let the model decide)', value: 'auto' },
      { name: '1:1     (square)',               value: '1:1'  },
      { name: '16:9    (widescreen)',           value: '16:9' },
      { name: '9:16    (portrait / vertical)',  value: '9:16' },
      { name: '4:3',                            value: '4:3'  },
      { name: '3:4',                            value: '3:4'  },
      { name: '3:2',                            value: '3:2'  },
      { name: '2:3',                            value: '2:3'  },
      { name: '4:5',                            value: '4:5'  },
      { name: '5:4',                            value: '5:4'  },
      { name: '21:9    (ultra-wide)',           value: '21:9' },
    ],
  });

  const imageSize = await select({
    message: 'Image size',
    default: 'auto',
    choices: [
      { name: 'auto    (let the model decide)', value: 'auto' },
      { name: '1K      (standard)',             value: '1K'   },
      { name: '2K',                             value: '2K'   },
      { name: '4K      (highest resolution)',   value: '4K'   },
    ],
  });

  cfg = {
    variations: parseInt(variationsStr, 10),
    aspectRatio,
    imageSize,
  };
}

// ---------------------------------------------------------------------------
// Generation helpers
// ---------------------------------------------------------------------------

let genCount    = 0;
let lastOutPath: string | null = null;

// Numbering carries on past results from earlier runs, so nothing is overwritten.
function nextOutputPath(): string {
  let path: string;
  do {
    genCount++;
    path = join(imageDir, `${imageName}-generated-${String(genCount).padStart(3, '0')}.png`);
  } while (existsSync(path));
  return path;
}

// A reply without an image (a refusal, a text-only answer) is a failed variation,
// not a rate limit, so it isn't retried on another model.
class NoImageError extends Error {}

async function generateOne(prompt: string, dataUrl: string, model: string): Promise<void> {
  const imageConfig: Record<string, string> = {};
  if (cfg.aspectRatio !== 'auto') imageConfig.aspect_ratio = cfg.aspectRatio;
  if (cfg.imageSize   !== 'auto') imageConfig.image_size   = cfg.imageSize;

  const body: Record<string, unknown> = {
    model,
    modalities: ['image', 'text'],
    messages: [
      {
        role:    'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text',      text: prompt                },
        ],
      },
    ],
  };
  if (Object.keys(imageConfig).length > 0) body.image_config = imageConfig;

  const res = await fetch(API_URL, {
    method:  'POST',
    headers: {
      Authorization:  `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/mikecann/img-remix',
      'X-Title':      'img-remix',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);

  const data    = await res.json() as any;
  // OpenRouter can answer 200 with only an error object (a provider failure).
  const message = data.choices?.[0]?.message;
  if (!message) {
    // A rate limit can come back as a 200 with an error object: still try the next model.
    if (Number(data.error?.code) === 429) throw new Error(`HTTP 429: ${data.error?.message ?? 'rate limited'}`);
    throw new NoImageError(`No image in response: ${data.error?.message ?? 'the response had no choices'}`);
  }
  const images  = message.images as Array<{ image_url: { url: string } }> | undefined;

  if (!images?.length) {
    throw new NoImageError(`No image in response.${message.content ? ` Model said: ${message.content}` : ''}`);
  }

  const b64Data = images[0].image_url?.url?.split(',', 2)[1];
  if (!b64Data) throw new NoImageError('No image in response: the image data was empty');
  // The image is paid for by now: if another run took this name meanwhile (or a dangling
  // link sits there), take the next one rather than throw the result away.
  let outPath = nextOutputPath();
  for (;;) {
    try {
      writeFileSync(outPath, Buffer.from(b64Data, 'base64'), { flag: 'wx' });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      outPath = nextOutputPath();
    }
  }

  lastOutPath = outPath;
  console.log(`  \x1b[32mSaved : ${basename(outPath)}\x1b[0m`);
  if (cfg.variations === 1 && message.content?.trim()) {
    console.log(`\x1b[90m  Model : ${message.content.trim()}\x1b[0m`);
  }
}

async function generateOneWithFallback(prompt: string, dataUrl: string): Promise<void> {
  for (const model of MODELS) {
    try {
      await generateOne(prompt, dataUrl, model);
      return;
    } catch (err) {
      const msg = String(err);
      if (!(err instanceof NoImageError) && msg.includes('429')) {
        console.warn(`  \x1b[33mWARNING: ${model} is rate-limited (429). Downgrading to next model...\x1b[0m`);
      } else {
        throw err;
      }
    }
  }
  throw new Error('All models rate-limited. Try again later.');
}

async function generate(prompt: string): Promise<boolean> {
  const varLabel = cfg.variations > 1 ? ` (${cfg.variations} variations)` : '';
  console.log(`\x1b[90m  Generating${varLabel}...\x1b[0m`);
  console.log('');

  const dataUrl = `data:${mimeType};base64,${readFileSync(imagePath).toString('base64')}`;

  let failures = 0;
  for (let i = 1; i <= cfg.variations; i++) {
    if (cfg.variations > 1) console.log(`\x1b[90m  Variation ${i} of ${cfg.variations}...\x1b[0m`);
    try {
      await generateOneWithFallback(prompt, dataUrl);
    } catch (err) {
      failures++;
      console.error(`  \x1b[31mERROR (variation ${i}): ${err}\x1b[0m`);
    }
  }

  console.log('');
  console.log(SEP);
  console.log('');
  return failures < cfg.variations;
}

if (batchPrompt !== null) {
  console.log('');
  console.log(SEP);
  console.log('\x1b[90m  Non-interactive mode (--prompt)\x1b[0m');
  console.log(SEP);
  console.log('');
  const ok = await generate(batchPrompt.trim());
  process.exit(ok ? 0 : 1);
}

console.log('');
console.log(SEP);
console.log('\x1b[90m  Type a prompt and press Enter.  open | folder | quit\x1b[0m');
console.log(SEP);
console.log('');

// ---------------------------------------------------------------------------
// Prompt loop
// ---------------------------------------------------------------------------

while (true) {
  let userInput: string;
  try {
    userInput = await input({ message: 'You' });
  } catch {
    console.log('\n  Bye.\n');
    break;
  }

  const cmd = userInput.trim();
  if (!cmd) continue;

  if (['quit', 'exit', 'q', ':q'].includes(cmd.toLowerCase())) {
    console.log('\n  Bye.\n');
    break;
  }

  if (cmd.toLowerCase() === 'open') {
    if (lastOutPath && existsSync(lastOutPath)) openPath(lastOutPath);
    else console.log('  No image generated yet.\n');
    continue;
  }

  if (cmd.toLowerCase() === 'folder') {
    openPath(imageDir);
    continue;
  }

  await generate(cmd);
}
