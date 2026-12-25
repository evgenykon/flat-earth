import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';

const ROOT = '/Users/evgenykon/Projects/flat-earth/src/content';
const CACHE_PATH = process.env.CACHE_PATH || '/tmp/flat-earth-en-cache.json';
const CONCURRENCY = Number(process.env.CONCURRENCY || 6);
const LIMIT = Number(process.argv[2] || 0); // 0 = all
const ONLY_KIND = process.env.KIND || '';

const CATEGORY_EN = {
  'Вода': 'Water',
  'Горизонт': 'Horizon',
  'Вращение': 'Rotation',
  'Гравитация': 'Gravity',
  'Космос': 'Space',
  'Навигация': 'Navigation',
  'Полюса и Антарктида': 'Poles and Antarctica',
  'Затмения': 'Eclipses',
  'Приливы': 'Tides',
  'Звёзды': 'Stars',
  'Фазы Луны': 'Moon Phases',
  'Солнце и Луна': 'Sun and Moon',
  'Солнце и сезоны': 'Sun and Seasons',
  'Писание': 'Scripture',
  'Прочее': 'Other',
};

const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chunkText(text) {
  if (text.length <= 450) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const chunks = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).length > 450) {
      if (cur) chunks.push(cur.trim());
      cur = s;
    } else {
      cur = cur ? cur + ' ' + s : s;
    }
  }
  if (cur) chunks.push(cur.trim());
  return chunks;
}

async function translateChunk(text) {
  const url =
    'https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=ru&tl=en&dt=t&q=' +
    encodeURIComponent(text);
  const r = await fetch(url);
  if (!r.ok) throw new Error('http ' + r.status);
  const data = await r.json();
  if (Array.isArray(data) && Array.isArray(data[0])) {
    const res = data[0].map((seg) => (seg && seg[0] ? seg[0] : '')).join('');
    if (res) return res;
  }
  throw new Error('bad response');
}

async function translateText(text) {
  const key = 'T:' + text;
  if (cache[key]) return cache[key];
  const chunks = chunkText(text);
  const out = [];
  for (const c of chunks) {
    let res = null;
    for (let attempt = 0; attempt < 4 && !res; attempt++) {
      try {
        res = (await translateChunk(c)).trim();
      } catch {
        await sleep(1000 * (attempt + 1));
      }
    }
    if (!res) return null;
    out.push(res);
  }
  const result = out.join(' ');
  cache[key] = result;
  return result;
}

function parseFile(content) {
  const m = content.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error('no frontmatter');
  const fmText = m[1];
  const body = m[2];
  const lines = fmText.split('\n');
  const fields = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('argument: |')) {
      const block = [];
      let j = i + 1;
      while (j < lines.length && (lines[j].startsWith('  ') || lines[j].trim() === '')) {
        block.push(lines[j]);
        j++;
      }
      fields.push({ key: 'argument', type: 'block', lines: block });
      i = j - 1;
      continue;
    }
    const mm = line.match(/^([A-Za-z_]+):\s*(.*)$/);
    if (mm) fields.push({ key: mm[1], type: 'scalar', raw: mm[2] });
    else fields.push({ key: null, type: 'raw', raw: line });
  }
  return { fields, body };
}

function unquote(v) {
  const t = v.trim();
  if (t.startsWith('"')) {
    try {
      return JSON.parse(t);
    } catch {
      return t.slice(1, -1);
    }
  }
  return t;
}

async function translateParagraph(p) {
  const trimmed = p.trim();
  if (!trimmed) return p;
  const quoted = trimmed.startsWith('«') && trimmed.endsWith('»');
  const text = quoted ? trimmed.slice(1, -1) : trimmed;
  const en = await translateText(text);
  if (en === null) return null;
  return quoted ? `«${en}»` : en;
}

async function processFile(srcFile, destFile) {
  const parsed = parseFile(readFileSync(srcFile, 'utf8'));
  const outFields = [];
  for (const f of parsed.fields) {
    if (f.type === 'raw') {
      outFields.push(f.raw);
    } else if (f.type === 'scalar') {
      if (f.key === 'category') {
        const ruCat = unquote(f.raw);
        outFields.push(`category: ${JSON.stringify(CATEGORY_EN[ruCat] || ruCat)}`);
      } else if (['title', 'claim', 'thesis'].includes(f.key)) {
        const ru = unquote(f.raw);
        const en = await translateParagraph(ru);
        if (en === null) return false;
        outFields.push(`${f.key}: ${JSON.stringify(en)}`);
      } else {
        outFields.push(`${f.key}: ${f.raw}`);
      }
    } else if (f.type === 'block') {
      // argument block: keep paragraph separation; translate non-empty lines groups
      const outLines = [];
      let cur = [];
      const flush = async () => {
        if (cur.length) {
          const en = await translateParagraph(cur.join(' '));
          if (en === null) return false;
          outLines.push('  ' + en);
          cur = [];
        }
        return true;
      };
      for (const l of f.lines) {
        if (l.trim() === '') {
          const ok = await flush();
          if (!ok) return false;
          outLines.push('');
        } else {
          cur.push(l.trim());
        }
      }
      if (!(await flush())) return false;
      while (outLines.length && outLines[outLines.length - 1] === '') outLines.pop();
      outFields.push('argument: |');
      outFields.push(...outLines);
    }
  }

  // body paragraphs
  const bodyParas = parsed.body.split(/\n{2,}/);
  const outParas = [];
  for (const p of bodyParas) {
    if (!p.trim()) continue;
    const en = await translateParagraph(p.replace(/\n/g, ' '));
    if (en === null) return false;
    outParas.push(en);
  }

  const content = `---\n${outFields.join('\n')}\n---\n\n${outParas.join('\n\n')}\n`;
  writeFileSync(destFile, content);
  return true;
}

for (const kind of ['light', 'dark'].filter((k) => !ONLY_KIND || k === ONLY_KIND)) {
  const srcDir = `${ROOT}/ru/${kind}`;
  const destDir = `${ROOT}/en/${kind}`;
  mkdirSync(destDir, { recursive: true });
  const all = readdirSync(srcDir).filter((f) => f.endsWith('.md')).sort();
  const todo = all.filter((f) => !existsSync(`${destDir}/${f}`));
  const files = LIMIT > 0 ? todo.slice(0, LIMIT) : todo;
  console.log(`${kind}: ${all.length} total, ${todo.length} todo, processing ${files.length}`);

  let idx = 0;
  let ok = 0;
  let failed = 0;
  async function worker() {
    while (idx < files.length) {
      const f = files[idx++];
      try {
        const res = await processFile(`${srcDir}/${f}`, `${destDir}/${f}`);
        if (res) ok++;
        else {
          failed++;
          console.log('F', f);
        }
      } catch (e) {
        failed++;
        console.log('E', f, e.message);
      }
      if ((ok + failed) % 25 === 0) {
        writeFileSync(CACHE_PATH, JSON.stringify(cache));
        console.log(`${kind}: ${ok + failed}/${files.length} ok=${ok} failed=${failed}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  writeFileSync(CACHE_PATH, JSON.stringify(cache));
  console.log(`${kind} done: ok=${ok} failed=${failed}`);
}
