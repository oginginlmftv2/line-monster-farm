#!/usr/bin/env node
/** アシストCMSの解説の著者・日付（cardsシートの末尾4列。P-013-1）を、GASソースを模擬シート上で実行して確認する。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repo = path.resolve(__dirname, '..');
const NOW = '2026-12-20T12:00:00+09:00';
const TODAY = '2026-12-20';

function loadGas({ rows = [], authorColumns = true, snapshot = [] } = {}) {
  const context = { console, JSON, Number, Object, String, Array, Date, Math, RegExp, Map, Set, isNaN, isFinite };
  vm.createContext(context);
  for (const file of ['20_assist.gs', '23_assist_hidden.gs', '24_assist_author.gs', '40_setup.gs']) {
    vm.runInContext(fs.readFileSync(path.join(repo, '_cms/gas', file), 'utf8'), context);
  }
  const headers = Array.from(context.ASST_HEADERS.cards);
  const width = headers.length - (authorColumns ? 0 : 4);
  const grid = [headers.slice(0, width), ...rows.map(row => headers.slice(0, width).map(key => row[key]))];
  const formats = [];
  const sheet = {
    getLastRow: () => grid.length,
    getLastColumn: () => grid[0].length,
    getMaxRows: () => grid.length,
    getMaxColumns: () => 26,
    getRange(row, column, rowCount = 1, columnCount = 1) {
      const range = {
        getValues: () => Array.from({ length: rowCount }, (_, r) => Array.from({ length: columnCount }, (_, c) => {
          const value = (grid[row - 1 + r] || [])[column - 1 + c];
          return value === undefined ? '' : value;
        })),
        getValue: () => range.getValues()[0][0],
        setValues: values => {
          values.forEach((line, r) => line.forEach((value, c) => { grid[row - 1 + r][column - 1 + c] = value; }));
          return range;
        },
        setValue: value => range.setValues([[value]]),
        setNumberFormat: format => { formats.push({ column, columnCount, format }); return range; },
        setFontWeight: () => range,
        setBackground: () => range,
      };
      return range;
    },
  };
  Object.assign(context, {
    asstRequireUser_: () => ({ nickname: 'tester', role: 'admin' }),
    asstAcquireScriptLock_: () => ({}),
    asstReleaseScriptLock_: () => {},
    asstSheet_: () => sheet,
    asstAppendLog_: () => {},
    asstDriveImageByName_: () => ({ bytes: [] }),
    monProfileUrlsByNickname_: () => ({ ぎん: '/profile.html' }),
    asstFetchJson_: () => ({ cards: snapshot }),
    Utilities: { formatDate: (date, zone, format) => {
      assert.strictEqual(format, 'yyyy-MM-dd');
      return new Date(date.getTime() + 9 * 3600000).toISOString().slice(0, 10);
    } },
    nowIso_: () => NOW,
    today_: () => TODAY,
  });
  const cell = (rowIndex, key) => grid[rowIndex + 1][headers.indexOf(key)];
  return { gas: context, headers, grid, formats, cell };
}

function cardRow(overrides = {}) {
  return {
    sourceOrder: 1, cardId: 'c0093-SSR', name: 'カード', rarity: 'SSR', aura: '白', cardType: '命中', monType: '怪物',
    image: '', event2: '', releasedAt: '', accessoryStatus: 'unknown', statsJson: '[]', limitBreakJson: 'null',
    ratingsJson: 'null', explanation: '本文1\n本文2', formationsJson: '[]', sapoRefJson: 'null', version: 1, updatedAt: NOW,
    updatedBy: 'seed', hidden: '', author: 'ぎん', contributors: '', createdAt: '', explanationUpdatedAt: '', ...overrides,
  };
}

function save(env, row, overrides = {}) {
  const card = { ...env.gas.asstCardFromRow_(row), ...overrides };
  return env.gas.api_asstSaveCard({ cardId: row.cardId, version: row.version, card });
}

const cases = [];
function test(label, fn) { cases.push([label, fn]); }

test('公開データには解説があるカードにだけ著者情報が付き、空の項目は書かない', () => {
  const { gas } = loadGas();
  const card = gas.asstCardFromRow_(cardRow());
  assert.strictEqual(card.author, 'ぎん');
  assert.strictEqual(card.authorUrl, '/profile.html');
  for (const key of ['contributors', 'createdAt', 'updatedAt']) assert(!(key in card), key);
  const empty = gas.asstCardFromRow_(cardRow({ explanation: '' }));
  for (const key of ['author', 'authorUrl', 'contributors', 'createdAt', 'updatedAt']) assert(!(key in empty), key);
});

test('行全体のupdatedAtではなく解説の更新日を出し、日付型のセルもYYYY-MM-DDにそろえる', () => {
  const { gas } = loadGas();
  const card = gas.asstCardFromRow_(cardRow({ contributors: 'ソラシド, てこん', createdAt: '2026/12/01', explanationUpdatedAt: new Date('2026-12-05T00:00:00+09:00') }));
  assert.deepStrictEqual(Array.from(card.contributors), ['ソラシド', 'てこん']);
  assert.strictEqual(card.createdAt, '2026-12-01');
  // vmの外で作ったDateも [object Date] と判定される
  assert.strictEqual(card.updatedAt, '2026-12-05');
});

test('評価や画像だけを変えて保存しても、著者・公開日・更新日は変わらない', () => {
  const row = cardRow({ explanationUpdatedAt: '2026-12-18' });
  const env = loadGas({ rows: [row] });
  save(env, row, { ratings: { ikusei: 4, karyo: 4, battle: 4, ta: 4 }, explanation: '本文1\r\n本文2\n' });
  assert.strictEqual(env.cell(0, 'author'), 'ぎん');
  assert.strictEqual(env.cell(0, 'createdAt'), '');
  assert.strictEqual(env.cell(0, 'explanationUpdatedAt'), '2026-12-18');
  assert.strictEqual(env.cell(0, 'updatedAt'), NOW);
});

test('解説の本文を変えると更新日だけが今日になり、公開日は推測で入れない', () => {
  const row = cardRow();
  const env = loadGas({ rows: [row] });
  save(env, row, { explanation: '書き直した本文', contributors: ['ソラシド', 'ソラシド', 'ぎん', ''] });
  assert.strictEqual(env.cell(0, 'explanationUpdatedAt'), TODAY);
  assert.strictEqual(env.cell(0, 'createdAt'), '');
  assert.strictEqual(env.cell(0, 'contributors'), 'ソラシド');
});

test('解説を空から書くと、公開日と更新日が今日になる', () => {
  const row = cardRow({ explanation: '', author: '' });
  const env = loadGas({ rows: [row] });
  save(env, row, { explanation: '新しい解説', author: 'てこん', contributors: [] });
  assert.strictEqual(env.cell(0, 'author'), 'てこん');
  assert.strictEqual(env.cell(0, 'createdAt'), TODAY);
  assert.strictEqual(env.cell(0, 'explanationUpdatedAt'), TODAY);
});

test('解説が空のカードには著者を記録しない', () => {
  const row = cardRow({ explanation: '', author: '' });
  const env = loadGas({ rows: [row] });
  save(env, row, { author: 'tester', contributors: [] });
  assert.strictEqual(env.cell(0, 'author'), '');
});

test('解説があるのに著者を空にした保存と、長すぎる名前を拒否する', () => {
  const row = cardRow();
  assert.throws(() => save(loadGas({ rows: [row] }), row, { author: ' ' }), /著者を入れてください/);
  assert.throws(() => save(loadGas({ rows: [row] }), row, { author: 'あ'.repeat(31) }), /30文字以下/);
});

test('著者の項目を送らない古い画面の保存は、今の著者・加筆を保つ', () => {
  const row = cardRow({ contributors: 'ソラシド' });
  const env = loadGas({ rows: [row] });
  save(env, row, { author: undefined, contributors: undefined });
  assert.strictEqual(env.cell(0, 'author'), 'ぎん');
  assert.strictEqual(env.cell(0, 'contributors'), 'ソラシド');
});

test('列が無い状態の保存は、setupの実行を促して止まる', () => {
  const row = cardRow();
  const env = loadGas({ rows: [row], authorColumns: false });
  assert.throws(() => save(env, row), /setup5_upgradeAssistCardAuthorColumns/);
});

test('setupは4列を足し、決めた時点で解説があったカードだけに「ぎん」を入れる。再実行しても変えない', () => {
  const rows = [
    cardRow({ cardId: 'c0001-MR' }),
    cardRow({ cardId: 'c0002-MR', explanation: '' }),
    cardRow({ cardId: 'c0003-MR', explanation: 'あとから書いた解説' }),
  ];
  const env = loadGas({ rows, authorColumns: false, snapshot: [
    { cardId: 'c0001-MR', explanation: '本文' }, { cardId: 'c0002-MR', explanation: '' }, { cardId: 'c0003-MR', explanation: '' },
  ] });
  const message = env.gas.asstUpgradeCardAuthorColumns_();
  assert.match(message, /1枚に入れました（対象 1枚）/);
  assert.match(message, /★著者が未設定の解説があります.*c0003-MR/);
  assert.deepStrictEqual(Array.from(env.grid[0]), env.headers);
  assert.strictEqual(env.cell(0, 'author'), 'ぎん');
  assert.strictEqual(env.cell(0, 'createdAt') || '', '');
  assert(!env.cell(1, 'author'));
  assert(!env.cell(2, 'author'));
  assert.deepStrictEqual(env.formats[0], { column: env.headers.indexOf('author') + 1, columnCount: 4, format: '@' });
  env.grid[1][env.headers.indexOf('author')] = 'てこん';
  assert.match(env.gas.asstUpgradeCardAuthorColumns_(), /0枚に入れました/);
  assert.strictEqual(env.cell(0, 'author'), 'てこん');
});

for (const [label, fn] of cases) {
  fn();
  console.log(`PASS ${label}`);
}
console.log(`OK ${cases.length}件`);
