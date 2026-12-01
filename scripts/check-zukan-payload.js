#!/usr/bin/env node
/**
 * モンスター図鑑の読み取り結果（スキル monster-zukan-capture が書く候補TSV）を、CMSへ貼る前に検査する（P-008-4）。
 *
 *   node scripts/check-zukan-payload.js <候補.tsv>
 *   node scripts/check-zukan-payload.js <候補.tsv> --emit <out.json>
 *
 * 候補TSVは列 `id name text bondLevel raiseCount totalPrize capturedAt provider`（タブ区切り・改行は「\n」）。
 * 規則は src/lib/monster-zukan.js（GASの 70_zukan.gs も同じ規則で保存時に止める）。
 * 育成記録（bondLevel raiseCount totalPrize）は 2026-12-01 から掲載しないので、列は空欄。入っていればFAIL。
 * 今の src/data/monster-zukan.json と比べて、新規・上書き（変わる項目）・変化なしを出す。
 * --emit は CMS「図鑑」タブの「候補JSONを貼り付け」へそのまま貼れるJSONを書く。FAILがあれば書かない。
 */

const fs = require('fs');
const path = require('path');
const zukan = require('../src/lib/monster-zukan');

const REPO = path.resolve(__dirname, '..');
const DB = 'src/data/monster-zukan.json';
const IDS = 'src/data/monster-ids.json';
const PAYLOAD_KIND = 'lmf-monster-zukan';
const PAYLOAD_SCHEMA = 1;

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(REPO, relative), 'utf8'));
}

/** DB の1件を、貼り付けJSONの1行（文字列の項目。text は本当の改行）にする。育成記録は持たない */
function payloadRow(entry) {
  const row = zukan.entryToRow(entry, '');
  return { id: row.id, name: row.name, text: row.text, capturedAt: row.capturedAt, provider: row.provider };
}

function compare(entry, current) {
  if (!current) return { kind: '新規', changes: [] };
  const before = payloadRow(current);
  const after = payloadRow(entry);
  const changes = Object.keys(after).filter(key => before[key] !== after[key]);
  return { kind: changes.length ? '上書き' : '変化なし', changes, before, after };
}

function main() {
  const args = process.argv.slice(2);
  const emitIndex = args.indexOf('--emit');
  const emitPath = emitIndex >= 0 ? args[emitIndex + 1] : '';
  const input = args.find((arg, index) => arg !== '--emit' && (emitIndex < 0 || index !== emitIndex + 1));
  if (!input || (emitIndex >= 0 && !emitPath)) {
    console.error('使い方: node scripts/check-zukan-payload.js <候補.tsv> [--emit <out.json>]');
    process.exit(2);
  }

  const idsJson = readJson(IDS);
  const { db, errors } = zukan.buildDb(fs.readFileSync(input, 'utf8'), idsJson, path.basename(input));
  for (const entry of (db && db.monsters) || []) {
    if (entry.record) errors.push(`「${entry.name}」に育成記録が入っている（育成記録は掲載しない。bondLevel・raiseCount・totalPrize は空欄にする）`);
  }
  if (errors.length || !db) {
    console.error(`FAIL ${errors.length}件`);
    for (const error of errors) console.error(`  ${error}`);
    process.exit(1);
  }

  const currentById = new Map((fs.existsSync(path.join(REPO, DB)) ? readJson(DB).monsters : []).map(entry => [entry.id, entry]));
  const counts = { 新規: 0, 上書き: 0, 変化なし: 0 };
  for (const entry of db.monsters) {
    const result = compare(entry, currentById.get(entry.id));
    counts[result.kind]++;
    const head = `${result.kind}  ${entry.id} ${entry.name}`;
    if (result.kind === '上書き') {
      console.log(`${head}（${result.changes.map(key => `${key}: ${JSON.stringify(result.before[key])} → ${JSON.stringify(result.after[key])}`).join(' / ')}）`);
    } else console.log(head);
    if (entry.provider !== zukan.OWNER) console.log(`  ※ 提供者「${entry.provider}」。CMSで貼るとき「本人の了解済み」の確認が要る`);
  }
  console.log(`\nOK ${db.monsters.length}体（新規 ${counts.新規}・上書き ${counts.上書き}・変化なし ${counts.変化なし}）`);

  if (emitPath) {
    const payload = { kind: PAYLOAD_KIND, schemaVersion: PAYLOAD_SCHEMA, rows: db.monsters.map(payloadRow) };
    fs.writeFileSync(emitPath, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`書き込み ${emitPath}（CMS「図鑑」タブの「候補JSONを貼り付け」へ貼る）`);
  }
}

if (require.main === module) main();

module.exports = { PAYLOAD_KIND, PAYLOAD_SCHEMA, payloadRow, compare };
