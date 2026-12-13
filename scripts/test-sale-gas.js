#!/usr/bin/env node
/** 売却時のCMS（_cms/gas/71_sale.gs）を、模擬シート上で実行して確認する。
 *  保存・未設定での削除・同時編集・不正値の拒否と、書き出しがリポジトリの規則（src/lib/monster-sale.js）を通ることを見る。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..');
const idsJson = JSON.parse(fs.readFileSync(path.join(repo, 'src/data/monster-ids.json'), 'utf8'));
const lib = require('../src/lib/monster-sale');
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
  for (const file of ['00_core.gs', '10_monster.gs', '71_sale.gs']) {
    vm.runInContext(fs.readFileSync(path.join(repo, '_cms/gas', file), 'utf8'), context);
  }
  Object.assign(context, {
    // monsters シート（採番前の体だけを置く。採番済みの体は monster-ids.json から来る）
    monReadAll_: () => PENDING_MONSTERS,
    book_: () => ({ getSheetByName: name => (name === 'monster_sale' ? sheet : null) }),
    requireScope_: scope => {
      assert.strictEqual(scope, 'monster');
      return { nickname: 'tester', role: 'admin' };
    },
    asstFetchJson_: url => {
      if (url.endsWith('/monster-ids.json')) return idsJson;
      throw new Error(`想定外の取得: ${url}`);
    },
  });
  return context;
}


const saleText = fs.readFileSync(path.join(repo, 'src/data/monster-sale.json'), 'utf8');
const saleJson = JSON.parse(saleText);
const asstFetchBase = (url) => {
  if (url.endsWith('/monster-sale.json')) return JSON.parse(saleText);
  if (url.endsWith('/monster-ids.json')) return idsJson;
  throw new Error(`想定外の取得: ${url}`);
};

const throwsWith = (fn, word) => assert.throws(fn, error => error.message.includes(word), word);

const headers = ['id', 'name', 'sale', 'lastEditor', 'editedAt'];
const sheet = mockSheet([headers]);
const gas = loadGas(sheet);

assert.deepStrictEqual(Array.from(gas.SALE_HEADERS.monster_sale), headers);
assert.strictEqual(gas.SALE_NOTE, lib.NOTE);
assert.deepStrictEqual(JSON.parse(JSON.stringify(gas.SALE_OPTIONS)), lib.OPTIONS);
assert.strictEqual(gas.saleBuildPublishText_(), null, '空のシートは公開に含めない');

const [first, second] = idsJson.monsters;
const base = { id: first.id, name: first.name, sale: 'powder', baseEditedAt: '' };
const saved = gas.api_saleSave(base).row;
assert.strictEqual(saved.sale, 'powder');
assert.strictEqual(gas.api_saleGet(first.id).row.sale, 'powder');
assert.strictEqual(gas.api_saleGet(second.id).row, null);

// 書き出しはリポジトリの規則を通り、バイト列も一致する
const text = gas.saleBuildPublishText_();
const normalized = lib.normalizeDb(JSON.parse(text), idsJson);
assert.deepStrictEqual(normalized.errors, []);
assert.strictEqual(JSON.stringify(normalized.db, null, 2) + '\n', text);

// 変更・追加・同時編集・不正値
assert.strictEqual(gas.api_saleSave({ ...base, sale: 'psyche', baseEditedAt: saved.editedAt }).row.sale, 'psyche');
throwsWith(() => gas.api_saleSave({ ...base, baseEditedAt: 'old' }), '他の人が');
throwsWith(() => gas.api_saleSave({ ...base, sale: 'gold', baseEditedAt: gas.api_saleGet(first.id).row.editedAt }), '不正');
throwsWith(() => gas.api_saleSave({ ...base, name: 'だれか', baseEditedAt: gas.api_saleGet(first.id).row.editedAt }), `id ${first.id} は`);
throwsWith(() => gas.api_saleSave({ ...base, id: '9999', baseEditedAt: '' }), 'モンスターにありません');
// 採番前の体（monsters シートにだけある）も保存でき、公開の書き出しに入る。名前が違えば止まる
throwsWith(() => gas.api_saleSave({ id: '9998', name: 'だれか', sale: 'psyche', baseEditedAt: '' }), 'id 9998 は');
const pending = gas.api_saleSave({ id: '9998', name: 'ミコウカイ', sale: 'psyche', baseEditedAt: '' }).row;
assert(JSON.parse(gas.saleBuildPublishText_()).monsters.some(entry => entry.id === '9998'));
gas.api_saleSave({ id: '9998', name: 'ミコウカイ', sale: '', baseEditedAt: pending.editedAt });
gas.api_saleSave({ id: second.id, name: second.name, sale: 'powder', baseEditedAt: '' });
const ids = JSON.parse(gas.saleBuildPublishText_()).monsters.map(entry => entry.id);
assert.deepStrictEqual(ids, [first.id, second.id].sort());

// 未設定で保存すると行を消す。最後の1行を消すと公開には含めない
const now = id => gas.api_saleGet(id).row.editedAt;
throwsWith(() => gas.api_saleSave({ id: first.id, name: first.name, sale: '', baseEditedAt: 'old' }), '他の人が');
assert.strictEqual(gas.api_saleSave({ id: first.id, name: first.name, sale: '', baseEditedAt: now(first.id) }).row, null);
gas.api_saleSave({ id: second.id, name: second.name, sale: '', baseEditedAt: now(second.id) });
assert.strictEqual(gas.api_saleGet(first.id).row, null);
assert.strictEqual(gas.saleBuildPublishText_(), null);

// 初回取り込み：mainのJSONを入れて書き出すと同じバイト列。2回目は何もしない
{
  const importSheet = mockSheet([headers]);
  const importGas = loadGas(importSheet);
  importGas.asstFetchJson_ = asstFetchBase;
  assert.strictEqual(importGas.saleBuildPublishText_(), null);
  assert(importGas.saleImportFromMain_().includes(`${saleJson.monsters.length} 行を取り込みました`));
  assert(importGas.saleImportFromMain_().includes('すでに行があります'));
  assert.strictEqual(importGas.saleBuildPublishText_(), saleText, '取り込み→書き出しで同じ');
}

console.log('売却時のCMS（71_sale.gs）の確認 PASS');
