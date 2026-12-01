#!/usr/bin/env node
/** モンスター図鑑のCMS（_cms/gas/70_zukan.gs）を、模擬シート上で実行して確認する（P-008-4）。
 *  main の monster-zukan.json を取り込んで書き出すと同じバイト列になること、保存・貼り付け・削除の規則を見る。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..');
const zukanText = fs.readFileSync(path.join(repo, 'src/data/monster-zukan.json'), 'utf8');
const zukanJson = JSON.parse(zukanText);
const idsJson = JSON.parse(fs.readFileSync(path.join(repo, 'src/data/monster-ids.json'), 'utf8'));
const lib = require('../src/lib/monster-zukan');

// SpreadsheetAppのシートを2次元配列で模擬する（1始まりの行・列）
function mockSheet(rows) {
  const data = rows.map(row => row.slice());
  const cell = (r, c) => (data[r - 1] && data[r - 1][c - 1] !== undefined ? data[r - 1][c - 1] : '');
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues() {
      return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j)));
    },
    setValues(values) {
      values.forEach((row, i) => row.forEach((value, j) => {
        while (data.length < r + i) data.push([]);
        data[r + i - 1][c + j - 1] = value;
      }));
      return this;
    },
    setNumberFormat() { return this; },
  });
  return {
    data,
    getRange: range,
    getLastRow: () => data.length,
    getLastColumn: () => Math.max(...data.map(row => row.length)),
    deleteRow: r => { data.splice(r - 1, 1); },
  };
}

function loadGas(sheet) {
  let clock = 0;
  const context = {
    console,
    JSON,
    Utilities: { formatDate: (_, __, pattern) => (pattern === 'yyyy-MM-dd' ? '2026-12-01' : `2026-12-01T10:00:${String(clock++).padStart(2, '0')}+09:00`) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  };
  vm.createContext(context);
  for (const file of ['00_core.gs', '70_zukan.gs']) {
    vm.runInContext(fs.readFileSync(path.join(repo, '_cms/gas', file), 'utf8'), context);
  }
  Object.assign(context, {
    book_: () => ({ getSheetByName: name => (name === 'monster_zukan' ? sheet : null) }),
    requireScope_: scope => {
      assert.strictEqual(scope, 'monster');
      return { nickname: 'tester', role: 'admin' };
    },
    asstFetchJson_: url => {
      if (url.endsWith('/monster-zukan.json')) return JSON.parse(zukanText);
      if (url.endsWith('/monster-ids.json')) return idsJson;
      throw new Error(`想定外の取得: ${url}`);
    },
  });
  return context;
}

const throwsWith = (fn, word) => assert.throws(fn, error => error.message.includes(word), word);

const headers = ['id', 'name', 'text', 'bondLevel', 'raiseCount', 'totalPrize', 'capturedAt', 'provider', 'providerConsentAt', 'lastEditor', 'editedAt'];
const sheet = mockSheet([headers]);
const gas = loadGas(sheet);

// 見出しと note がリポジトリの規則と同じ
assert.deepStrictEqual(Array.from(gas.ZUKAN_HEADERS.monster_zukan), headers);
assert.strictEqual(gas.ZUKAN_NOTE, lib.NOTE);
assert.strictEqual(gas.ZUKAN_OWNER, lib.OWNER);

// シートが空の間は書き出さない（mainのJSONを残す）
assert.strictEqual(gas.zukanBuildPublishText_(), null);

// 初回取り込み → 書き出しが main と同じバイト列。2回目は何もしない
assert(gas.zukanImportFromMain_().includes(`${zukanJson.monsters.length} 行を取り込みました`));
assert(gas.zukanImportFromMain_().includes('すでに行があります'));
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '取り込み→書き出しで同じ');

// 1体の育成回数を書き換える → 書き出しに出る。賞金額のカンマは外して持つ
const sample = zukanJson.monsters.find(entry => entry.record);
const row = gas.api_zukanGet(sample.id).row;
const base = { id: sample.id, name: sample.name, text: sample.text, bondLevel: row.bondLevel, raiseCount: String(sample.record.raiseCount + 1), totalPrize: Number(sample.record.totalPrize).toLocaleString('en-US'), capturedAt: '2026-12-01', provider: '運営者' };
const saved = gas.api_zukanSave({ ...base, baseEditedAt: row.editedAt }).row;
assert.strictEqual(saved.totalPrize, String(sample.record.totalPrize));
const written = JSON.parse(gas.zukanBuildPublishText_());
assert.strictEqual(written.monsters.find(entry => entry.id === sample.id).record.raiseCount, sample.record.raiseCount + 1);
// 書き出しはリポジトリの規則（verify.js 検査28）をそのまま通る
const normalized = lib.normalizeDb(written, idsJson);
assert.deepStrictEqual(normalized.errors, []);
assert.strictEqual(JSON.stringify(normalized.db), JSON.stringify(written));

// 止めるもの
const now = () => gas.api_zukanGet(sample.id).row.editedAt;
throwsWith(() => gas.api_zukanSave({ ...base, baseEditedAt: 'old' }), '他の人が');
throwsWith(() => gas.api_zukanSave({ ...base, provider: 'たろう', baseEditedAt: now() }), '運営者の記録だけ');
throwsWith(() => gas.api_zukanSave({ ...base, bondLevel: '', raiseCount: '', totalPrize: '', provider: 'たろう', baseEditedAt: now() }), '了解済み');
throwsWith(() => gas.api_zukanSave({ ...base, text: 'a<b>', baseEditedAt: now() }), '< >');
throwsWith(() => gas.api_zukanSave({ ...base, text: 'a\tb', baseEditedAt: now() }), 'タブ');
throwsWith(() => gas.api_zukanSave({ ...base, text: ' \n ', baseEditedAt: now() }), '空');
throwsWith(() => gas.api_zukanSave({ ...base, raiseCount: '', baseEditedAt: now() }), '3つとも');
throwsWith(() => gas.api_zukanSave({ ...base, bondLevel: 'Lv50', baseEditedAt: now() }), '絆レベル');
throwsWith(() => gas.api_zukanSave({ ...base, capturedAt: '2099-01-01', baseEditedAt: now() }), '未来');
throwsWith(() => gas.api_zukanSave({ ...base, name: 'だれか', baseEditedAt: now() }), `id ${sample.id} は`);
throwsWith(() => gas.api_zukanSave({ ...base, id: '9999', baseEditedAt: '' }), '公開済みのモンスターにありません');

// 運営者以外の提供（了解あり）は文章だけ入る。了解の日時が残る
const provided = gas.api_zukanSave({ ...base, bondLevel: '', raiseCount: '', totalPrize: '', provider: 'たろう', consent: true, baseEditedAt: now() }).row;
assert(provided.providerConsentAt);
assert.strictEqual(JSON.parse(gas.zukanBuildPublishText_()).monsters.find(entry => entry.id === sample.id).record, undefined);

// 候補JSONの貼り付け：元の値へ戻す。全行を検査してから書き、変化なしは書かない
const second = zukanJson.monsters.find(entry => entry.id !== sample.id);
const asRow = entry => { const out = lib.entryToRow(entry, ''); delete out._at; return out; };
throwsWith(() => gas.api_zukanImport({ kind: 'x', schemaVersion: 1, rows: [asRow(sample)] }), '候補JSONではありません');
throwsWith(() => gas.api_zukanImport({ kind: 'lmf-monster-zukan', schemaVersion: 1, rows: [asRow(sample), asRow(sample)] }), '重複');
throwsWith(() => gas.api_zukanImport({ kind: 'lmf-monster-zukan', schemaVersion: 1, rows: [asRow(second), { ...asRow(sample), name: 'だれか' }] }), 'は「');
const imported = gas.api_zukanImport({ kind: 'lmf-monster-zukan', schemaVersion: 1, rows: [asRow(sample), asRow(second)] });
assert.deepStrictEqual({ ...imported.counts }, { added: 0, updated: 1, unchanged: 1 });
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '貼り付けで元へ戻る');

// 削除 → 書き出しから消える。新規の貼り付けで末尾に足り、ID順で書き出す
gas.api_zukanDelete({ id: sample.id, baseEditedAt: now() });
assert(!JSON.parse(gas.zukanBuildPublishText_()).monsters.some(entry => entry.id === sample.id));
assert.deepStrictEqual({ ...gas.api_zukanImport({ kind: 'lmf-monster-zukan', schemaVersion: 1, rows: [asRow(sample)] }).counts }, { added: 1, updated: 0, unchanged: 0 });
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '削除→足し直しで元へ戻る（ID順）');

// シートで同じ体が2行あれば公開を止める
sheet.data.push(sheet.data[1].slice());
throwsWith(() => gas.zukanBuildPublishText_(), '重複');

console.log('test-zukan-gas: OK');
