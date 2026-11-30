#!/usr/bin/env node
/**
 * モンスター図鑑のTSVを取り込む（P-008-2）。
 *
 *   node scripts/import-monster-zukan-tsv.js
 *   node scripts/import-monster-zukan-tsv.js --dry
 *
 * src/data/_source/monster-zukan.tsv を読み、src/data/monster-zukan.json をまるごと書き直す。
 * id と name が monster-ids.json と食い違えばFAIL（取り違え防止）。規則は src/lib/monster-zukan.js。
 * JSON は手で編集しない（verify.js 検査28がTSVとの一致を見る）。
 */

const fs = require('fs');
const path = require('path');
const zukan = require('../src/lib/monster-zukan');

const REPO = path.resolve(__dirname, '..');
const TSV = 'src/data/_source/monster-zukan.tsv';
const DB = 'src/data/monster-zukan.json';
const IDS = 'src/data/monster-ids.json';

function rebuild() {
  const idsJson = JSON.parse(fs.readFileSync(path.join(REPO, IDS), 'utf8'));
  return zukan.buildDb(fs.readFileSync(path.join(REPO, TSV), 'utf8'), idsJson, TSV);
}

function main() {
  const { db, errors } = rebuild();
  if (errors.length) {
    console.error(`FAIL ${errors.length}件`);
    for (const error of errors) console.error(`  ${error}`);
    process.exit(1);
  }
  const withRecord = db.monsters.filter(entry => entry.record).length;
  console.log(`読み込み ${TSV} / ${db.monsters.length}体（育成記録あり ${withRecord}）`);
  if (process.argv.includes('--dry')) { console.log('--dry のため書き込みません'); return; }
  fs.writeFileSync(path.join(REPO, DB), `${JSON.stringify(db, null, 2)}\n`);
  console.log(`書き込み ${DB}`);
}

if (require.main === module) main();

module.exports = { TSV, DB, rebuild };
