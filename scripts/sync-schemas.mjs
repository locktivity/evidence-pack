// Copies the normalized type schemas from an epack checkout into
// spec/v1/schemas: each one as <name>.v1.json and as the JSON block in
// Section 2 of <name>.md.
//
//   node scripts/sync-schemas.mjs ../epack           write the files
//   node scripts/sync-schemas.mjs ../epack --check   exit 1 if any differ
//
// Check out epack at the tag in scripts/epack-version.txt first. The copies
// leave out epack's x-epack-* keywords, whose meaning each page states in its
// prose, and carry the type's URL on evidencepack.org as their $id. A field
// the SDK describes only in x-epack-summary gets that text as its description.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const check = args.includes('--check');
const [epackDir] = args.filter((a) => a !== '--check');
if (!epackDir) {
  console.error('usage: node scripts/sync-schemas.mjs <epack checkout> [--check]');
  process.exit(2);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const schemaDir = path.join(root, 'spec/v1/schemas');
const TYPES = [
  'access-posture', 'cloud-posture', 'email-dns', 'endpoint-posture',
  'idp-posture', 'tls', 'vcs-posture', 'vuln-scanning',
];
const typeURL = (name) => `https://evidencepack.org/types/evidencepack/${name}@v1.json`;

function withoutEpackKeys(value) {
  if (Array.isArray(value)) return value.map(withoutEpackKeys);
  if (value && typeof value === 'object') {
    const out = Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !k.startsWith('x-epack-'))
        .map(([k, v]) => [k, withoutEpackKeys(v)]),
    );
    if (!('description' in value) && typeof value['x-epack-summary'] === 'string') {
      out.description = value['x-epack-summary'];
    }
    return out;
  }
  return value;
}

const indentOf = (line) => line.match(/^\s*/)[0].length;

// hasDescription reports whether the object holding line i has a description
// key. Its other keys share the line's indent, and the object ends at the
// first line above or below with a smaller indent.
function hasDescription(lines, i) {
  const indent = indentOf(lines[i]);
  for (const step of [-1, 1]) {
    for (let j = i + step; j >= 0 && j < lines.length && indentOf(lines[j]) >= indent; j += step) {
      if (indentOf(lines[j]) === indent && lines[j].trimStart().startsWith('"description":')) return true;
    }
  }
  return false;
}

// Dropping lines keeps the SDK file's own layout, so a diff of the copy shows
// only what changed in the schema. The result is compared with the parsed
// schema below, so a keyword that spans lines fails loudly here.
function strip(text, name) {
  const lines = text.split('\n')
    .map((l, i, all) => (/^\s*"x-epack-summary":/.test(l) && !hasDescription(all, i)
      ? l.replace('"x-epack-summary":', '"description":')
      : l))
    .filter((l) => !/^\s*"x-epack-[^"]*":/.test(l));
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^\s*[}\]]/.test(lines[i + 1])) lines[i] = lines[i].replace(/,\s*$/, '');
  }
  let out = lines.join('\n');
  const id = `  "$id": "${typeURL(name)}",`;
  if (/^ {2}"\$id": "[^"]*",$/m.test(out)) {
    out = out.replace(/^ {2}"\$id": "[^"]*",$/m, id);
  } else {
    out = out.replace(/^( {2}"\$schema": "[^"]*",)$/m, `$1\n${id}`);
  }
  const want = { ...withoutEpackKeys(JSON.parse(text)), $id: typeURL(name) };
  if (JSON.stringify(sorted(JSON.parse(out))) !== JSON.stringify(sorted(want))) {
    throw new Error(`${name}: removing the x-epack-* lines left a different schema`);
  }
  return out.endsWith('\n') ? out : `${out}\n`;
}

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]));
  }
  return value;
}

function withBlock(md, json, name) {
  const re = /(## 2\. Schema\n[\s\S]*?```json\n)[\s\S]*?(\n```)/;
  if (!re.test(md)) throw new Error(`${name}.md has no JSON block in Section 2`);
  return md.replace(re, (_, open, close) => `${open}${json.trimEnd()}${close}`);
}

const stale = [];
for (const name of TYPES) {
  const sdk = fs.readFileSync(path.join(epackDir, `componentsdk/schema/normalized/${name}.v1.json`), 'utf8');
  const json = strip(sdk, name);
  const jsonPath = path.join(schemaDir, `${name}.v1.json`);
  const mdPath = path.join(schemaDir, `${name}.md`);
  const md = withBlock(fs.readFileSync(mdPath, 'utf8'), json, name);
  for (const [file, text] of [[jsonPath, json], [mdPath, md]]) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current === text) continue;
    if (check) stale.push(path.relative(root, file));
    else fs.writeFileSync(file, text);
  }
}

if (stale.length) {
  console.error('These files differ from the epack schemas. Run node scripts/sync-schemas.mjs <epack checkout> at the tag in scripts/epack-version.txt:');
  for (const f of stale) console.error(`  ${f}`);
  process.exit(1);
}
