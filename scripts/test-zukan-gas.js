#!/usr/bin/env node
/** モンスター図鑑のCMS（_cms/gas/70_zukan.gs）を、模擬シート上で実行して確認する（P-008-4）。
 *  main の monster-zukan.json を取り込んで書き出すと同じバイト列になること、保存・貼り付け・削除の規則を見る。
 *  育成記録は 2026-12-01 から掲載しないので、CMSは記録を受け付けない。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..');
const zukanText = fs.readFileSync(path.join(repo, 'src/data/monster-zukan.json'), 'utf8');
const zukanJson = JSON.parse(zukanText);
const idsJson = JSON.parse(fs.readFileSync(path.join(repo, 'src/data/monster-ids.json'), 'utf8'));
const lib = require('../src/lib/monster-zukan');
const TODAY = '2099-12-31';
// 公開前（monster-ids.json に無い）でも monsters シートにある体は、図鑑・売却時を先に入れられる
const PENDING_MONSTERS = [{ id: '9998', name: 'ミコウカイ' }];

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
    // 「今日」は本物の main の撮影日より必ず後にする（固定の日付だと、その翌日に撮った体で取り込みが「未来」と落ちる）
    Utilities: { formatDate: (_, __, pattern) => (pattern === 'yyyy-MM-dd' ? TODAY : `${TODAY}T10:00:${String(clock++).padStart(2, '0')}+09:00`) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  };
  vm.createContext(context);
  for (const file of ['00_core.gs', '10_monster.gs', '70_zukan.gs']) {
    vm.runInContext(fs.readFileSync(path.join(repo, '_cms/gas', file), 'utf8'), context);
  }
  Object.assign(context, {
    // monsters シート（採番前の体だけを置く。採番済みの体は monster-ids.json から来る）
    monReadAll_: () => PENDING_MONSTERS,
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

const headers = ['id', 'name', 'text', 'capturedAt', 'provider', 'providerConsentAt', 'lastEditor', 'editedAt'];
const sheet = mockSheet([headers]);
const gas = loadGas(sheet);

// 見出しと note がリポジトリの規則と同じ。育成記録の列は持たない（2026-12-01〜 掲載しない）
assert.deepStrictEqual(Array.from(gas.ZUKAN_HEADERS.monster_zukan), headers);
assert.strictEqual(gas.ZUKAN_NOTE, lib.NOTE);
assert.strictEqual(gas.ZUKAN_OWNER, lib.OWNER);
assert(!zukanJson.monsters.some(entry => entry.record), 'mainのJSONに育成記録は無い');

// シートが空の間は書き出さない（mainのJSONを残す）
assert.strictEqual(gas.zukanBuildPublishText_(), null);

// 初回取り込み → 書き出しが main と同じバイト列。2回目は何もしない
assert(gas.zukanImportFromMain_().includes(`${zukanJson.monsters.length} 行を取り込みました`));
assert(gas.zukanImportFromMain_().includes('すでに行があります'));
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '取り込み→書き出しで同じ');

// 1体の撮影日を書き換える → 書き出しに出る
const sample = zukanJson.monsters[0];
const row = gas.api_zukanGet(sample.id).row;
const base = { id: sample.id, name: sample.name, text: sample.text, capturedAt: '2026-11-30', provider: '運営者' };
gas.api_zukanSave({ ...base, baseEditedAt: row.editedAt });
const written = JSON.parse(gas.zukanBuildPublishText_());
assert.strictEqual(written.monsters.find(entry => entry.id === sample.id).capturedAt, '2026-11-30');
// 書き出しはリポジトリの規則（verify.js 検査28）をそのまま通る
const normalized = lib.normalizeDb(written, idsJson);
assert.deepStrictEqual(normalized.errors, []);
assert.strictEqual(JSON.stringify(normalized.db), JSON.stringify(written));

// 止めるもの
const now = () => gas.api_zukanGet(sample.id).row.editedAt;
throwsWith(() => gas.api_zukanSave({ ...base, baseEditedAt: 'old' }), '他の人が');
throwsWith(() => gas.api_zukanSave({ ...base, raiseCount: '12', baseEditedAt: now() }), '育成記録');
throwsWith(() => gas.api_zukanSave({ ...base, provider: 'たろう', baseEditedAt: now() }), '了解済み');
throwsWith(() => gas.api_zukanSave({ ...base, text: 'a<b>', baseEditedAt: now() }), '< >');
throwsWith(() => gas.api_zukanSave({ ...base, text: 'a\tb', baseEditedAt: now() }), 'タブ');
throwsWith(() => gas.api_zukanSave({ ...base, text: ' \n ', baseEditedAt: now() }), '空');
throwsWith(() => gas.api_zukanSave({ ...base, capturedAt: '2100-01-01', baseEditedAt: now() }), '未来');
throwsWith(() => gas.api_zukanSave({ ...base, capturedAt: '12/1', baseEditedAt: now() }), 'YYYY-MM-DD');
throwsWith(() => gas.api_zukanSave({ ...base, name: 'だれか', baseEditedAt: now() }), `id ${sample.id} は`);
throwsWith(() => gas.api_zukanSave({ ...base, id: '9999', baseEditedAt: '' }), 'モンスターにありません');
// 採番前の体（monsters シートにだけある）も保存できる。名前が違えば止まる
throwsWith(() => gas.api_zukanSave({ ...base, id: '9998', baseEditedAt: '' }), 'id 9998 は');
const pendingRow = gas.api_zukanSave({ ...base, id: '9998', name: 'ミコウカイ', baseEditedAt: '' }).row;
assert(JSON.parse(gas.zukanBuildPublishText_()).monsters.some(entry => entry.id === '9998'));
gas.api_zukanDelete({ id: '9998', baseEditedAt: pendingRow.editedAt });

// 運営者以外の提供（了解あり）。了解の日時が残り、同じ提供者のままなら次から確認は要らない
const provided = gas.api_zukanSave({ ...base, provider: 'たろう', consent: true, baseEditedAt: now() }).row;
assert(provided.providerConsentAt);
assert(gas.api_zukanSave({ ...base, provider: 'たろう', capturedAt: '2026-12-01', baseEditedAt: now() }).row.providerConsentAt);
assert.strictEqual(JSON.parse(gas.zukanBuildPublishText_()).monsters.find(entry => entry.id === sample.id).provider, 'たろう');

// 候補JSONの貼り付け：元の値へ戻す。全行を検査してから書き、変化なしは書かない
const second = zukanJson.monsters[1];
const asRow = entry => ({ id: entry.id, name: entry.name, text: entry.text, capturedAt: entry.capturedAt, provider: entry.provider });
const kind = { kind: 'lmf-monster-zukan', schemaVersion: 1 };
throwsWith(() => gas.api_zukanImport({ kind: 'x', schemaVersion: 1, rows: [asRow(sample)] }), '候補JSONではありません');
throwsWith(() => gas.api_zukanImport({ ...kind, rows: [asRow(sample), asRow(sample)] }), '重複');
throwsWith(() => gas.api_zukanImport({ ...kind, rows: [asRow(second), { ...asRow(sample), name: 'だれか' }] }), 'は「');
throwsWith(() => gas.api_zukanImport({ ...kind, rows: [{ ...asRow(sample), bondLevel: '50MAX' }] }), '育成記録');
throwsWith(() => gas.api_zukanImport({ ...kind, rows: [{ ...asRow(second), provider: 'じろう' }] }), '了解済み');
const imported = gas.api_zukanImport({ ...kind, rows: [asRow(sample), asRow(second)] });
assert.deepStrictEqual({ ...imported.counts }, { added: 0, updated: 1, unchanged: 1 });
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '貼り付けで元へ戻る');

// 削除 → 書き出しから消える。新規の貼り付けで末尾に足し、ID順で書き出す
gas.api_zukanDelete({ id: sample.id, baseEditedAt: now() });
assert(!JSON.parse(gas.zukanBuildPublishText_()).monsters.some(entry => entry.id === sample.id));
assert.deepStrictEqual({ ...gas.api_zukanImport({ ...kind, rows: [asRow(sample)] }).counts }, { added: 1, updated: 0, unchanged: 0 });
assert.strictEqual(gas.zukanBuildPublishText_(), zukanText, '削除→足し直しで元へ戻る（ID順）');

// シートで同じ体が2行あれば公開を止める
sheet.data.push(sheet.data[1].slice());
throwsWith(() => gas.zukanBuildPublishText_(), '重複');

console.log('test-zukan-gas: OK');
