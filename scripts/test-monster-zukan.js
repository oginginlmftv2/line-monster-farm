#!/usr/bin/env node
/**
 * モンスター図鑑の規則（候補TSVの読み取り・JSONの作り直し）を確かめる（P-008-2・P-008-4）。本番のJSONは書き換えない。
 * 同じ規則を _cms/gas/70_zukan.gs も持つ。
 *   node scripts/test-monster-zukan.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const lib = require('../src/lib/monster-zukan');

const repo = path.resolve(__dirname, '..');
const idsJson = JSON.parse(fs.readFileSync(path.join(repo, 'src/data/monster-ids.json'), 'utf8'));
const HEAD = lib.HEADER.join('\t');
const tsv = (...rows) => [HEAD, ...rows.map(row => row.join('\t'))].join('\n');
const build = (...rows) => lib.buildDb(tsv(...rows), idsJson, 'test.tsv');
const has = (errors, word) => errors.some(error => error.includes(word));

// 見本2体（責任者のスクショ 2026-11-15）
{
  const { db, errors } = build(
    ['0155', 'ミーア', '明るくさわやかな性格で、アイドル性が高く\\n多くのブリーダーが憧れるモンスター\\n着ている服は自らデザインしたとか', '50MAX', '19', '556,278', '2026-11-15', '運営者'],
    ['0115', 'スエコ', 'マコツ博士によって発見され\\n名付けられたが名前の由来は不明', '50MAX', '26', '629,336', '2026-11-15', '運営者'],
  );
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(db.monsters.map(entry => entry.id), ['0115', '0155'], 'ID順に並べる');
  assert.strictEqual(db.monsters[1].text.split('\n').length, 3, '改行はそのまま残す');
  assert.deepStrictEqual(db.monsters[0].record, { bondLevel: 50, bondMax: true, raiseCount: 26, totalPrize: 629336 });
  assert.strictEqual(lib.formatBond(db.monsters[0].record), 'Lv.50（MAX）');
  assert.strictEqual(lib.formatNumber(629336), '629,336');
}

// 文章だけ提供を受けた体（育成記録は空・提供者の名前）
{
  const { db, errors } = build(['0115', 'スエコ', 'ぶん', '', '', '', '2026-12-01', 'たろう']);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(db.monsters[0].record, undefined);
  assert.strictEqual(db.monsters[0].provider, 'たろう');
}

// 取り違え・書き損じは止める
assert(has(build(['0115', 'ミーア', 'ぶん', '', '', '', '2026-11-15', '運営者']).errors, 'name 列'), 'IDと名前の食い違い');
assert(has(build(['9999', 'だれか', 'ぶん', '', '', '', '2026-11-15', '運営者']).errors, 'monster-ids.json に無い'));
assert(has(build(['0115', 'スエコ', 'ぶん', '50', '', '', '2026-11-15', '運営者']).errors, '3つとも'), '育成記録の一部だけ');
assert(has(build(['0115', 'スエコ', 'ぶん', '50', '3', '100', '2026-11-15', 'たろう']).errors, '運営者の記録だけ'), '他人の育成記録');
assert(has(build(['0115', 'スエコ', '', '', '', '', '2026-11-15', '運営者']).errors, '文章が空'));
assert(has(build(['0115', 'スエコ', '<b>ぶん</b>', '', '', '', '2026-11-15', '運営者']).errors, 'HTML'));
assert(has(build(['0115', 'スエコ', 'ぶん', '', '', '', '11/15', '運営者']).errors, 'capturedAt'));
assert(has(build(['0115', 'スエコ', 'ぶん', '', '', '', '2026-11-15', '']).errors, 'provider が空'));
assert(has(build(['0115', 'スエコ', 'ぶん', 'Lv50', '3', '100', '2026-11-15', '運営者']).errors, 'bondLevel'));
assert(has(build(
  ['0115', 'スエコ', 'ぶん', '', '', '', '2026-11-15', '運営者'],
  ['0115', 'スエコ', 'ぶん', '', '', '', '2026-11-15', '運営者'],
).errors, '重複'));
assert(has(lib.buildDb('name\tid\n', idsJson).errors, 'ヘッダー'));

// 文章のタブは止める（CMSの入力欄・候補TSVのどちらでも）
{
  const errors = [];
  lib.rowToEntry({ _at: 't', id: '0115', name: 'スエコ', text: 'ぶ\tん', capturedAt: '2026-11-15', provider: '運営者' }, idsJson, errors);
  assert(has(errors, 'タブ'));
}

// JSON → 行 → JSON で元に戻る（verify.js 検査28・GASの書き出しと同じ形）
{
  const { db } = build(
    ['0155', 'ミーア', 'いち\\nに', '50MAX', '19', '556,278', '2026-11-15', '運営者'],
    ['0115', 'スエコ', 'ぶん', '', '', '', '2026-12-01', 'たろう'],
  );
  const again = lib.normalizeDb(JSON.parse(JSON.stringify(db)), idsJson);
  assert.deepStrictEqual(again.errors, []);
  assert.strictEqual(JSON.stringify(again.db), JSON.stringify(db), '作り直しても同じ');
  assert.strictEqual(db.note, lib.NOTE);
  assert.deepStrictEqual(lib.entryToRow(db.monsters[1], 'x').bondLevel, '50MAX');
  assert.strictEqual(lib.entryToRow(db.monsters[1], 'x').totalPrize, '556278', '行へ戻すときカンマは付けない');
  // 並びが崩れたJSONは、作り直すと形が変わる（検査28がFAILにする）
  const shuffled = { ...db, monsters: [...db.monsters].reverse() };
  assert.notStrictEqual(JSON.stringify(lib.normalizeDb(shuffled, idsJson).db), JSON.stringify(shuffled));
  assert(has(lib.normalizeDb({ monsters: null }, idsJson).errors, '配列'));
}

console.log('test-monster-zukan: OK');
