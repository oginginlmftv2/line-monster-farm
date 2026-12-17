#!/usr/bin/env node
/** アシストカードのステータス取り込み（P-014）を、検査スクリプト・GAS（27_assist_stats.gs）・画面（ui_assist_stats.html）の3か所で確認する。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { checkPayload, toCmsPayload } = require('./check-assist-effect-payload');

const repo = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const NOW = '2026-12-20T12:00:00+09:00';
const JINGOROU = [{ label: '応援効果', value: '+30%' }, { label: '得意率', value: '+40%' }, { label: '初期ジャッジ', value: '+30' }];
const OTHER = [{ label: '応援効果', value: '+34%' }, { label: '得意率', value: '+35%' }, { label: '初期ジャッジ', value: '+28' }];
const GUARD = [{ label: '応援効果', value: '+30%' }, { label: '得意率', value: '+40%' }, { label: '初期ガード', value: '+30' }];

const cases = [];
function test(label, fn) { cases.push([label, fn]); }

// ---------------------------------------------------------------- 検査スクリプト
const cardsDoc = { cards: [
  { cardId: 'g3-MR-jingorou', name: 'ジンゴロウ', rarity: 'MR', aura: '緑', monType: '幻霊', cardType: 'ジャッジ', stats: [] },
  { cardId: 'c19h-MR-aufieru', name: 'アウフィエル', rarity: 'MR', aura: '黄', monType: '創造', cardType: 'ジャッジ', stats: OTHER },
  { cardId: 'c0007-MR', name: 'ライバル', rarity: 'MR', aura: '赤', monType: '獣族', cardType: 'ライバル', stats: [] },
] };
const entry = (overrides = {}) => ({ cardId: 'g3-MR-jingorou', level: '60/60', limitBreak: 4, sourceScreenshots: ['a.png'], stats: plain(JINGOROU), ...overrides });
const check = payload => checkPayload(payload, { cardsDoc, effectsDoc: { cards: {} } });
const effect = { name: 'トレ効果アップ +10%', description: '基礎ステータスの上昇量アップ', unlockRank: '無凸', conditional: 0, conditions: null };
const has = (lines, pattern) => assert.ok(lines.some(line => pattern.test(line)), `${pattern} が無い: ${lines.join(' / ')}`);

test('検査: ジンゴロウの見本はFAIL 0・WARN 0で、複数カードの形で書き出す', () => {
  const issues = check(entry());
  assert.deepStrictEqual([issues.fail, issues.warn], [[], []]);
  const cms = toCmsPayload(entry());
  assert.strictEqual(cms.kind, 'lmf-assist-stats');
  assert.deepStrictEqual(cms.cards, [entry()]);
});

test('検査: Lvが最大でない・4凸でない・40/40はFAIL', () => {
  has(check(entry({ level: '1/40', limitBreak: 0 })).fail, /Lvが最大ではない/);
  has(check(entry({ level: '40/40', limitBreak: 0 })).fail, /limitBreak/);
  has(check(entry({ level: undefined })).fail, /level は/);
  has(check(entry({ level: '55/55' })).warn, /MRの4凸のLv上限は60/);
});

test('検査: 件数・重複・値の形・初期親密度・カードタイプ違いはFAIL', () => {
  const swap = (index, row) => entry({ stats: JINGOROU.map((item, i) => (i === index ? row : item)) });
  has(check(entry({ stats: JINGOROU.slice(0, 2) })).fail, /3件ちょうど/);
  has(check(swap(1, { label: '応援効果', value: '+40%' })).fail, /重複/);
  has(check(swap(0, { label: '応援効果', value: '30%' })).fail, /値は/);
  has(check(swap(0, { label: '初期親密度', value: '+60' })).fail, /初期親密度は入れない/);
  has(check(swap(2, { label: '初期ガード', value: '+30' })).fail, /カードタイプ（ジャッジ）と違う/);
  has(check(swap(0, { label: '応援効果', value: '+30%', note: 'x' })).fail, /文字列2つ/);
});

test('検査: 項目の組・単位・登録済みの値との違いはWARN', () => {
  has(check(entry({ stats: [{ label: '体力上限', value: '+28' }, ...JINGOROU.slice(1)] })).warn, /項目の組が登録済み/);
  has(check(entry({ stats: [{ label: '応援効果', value: '+30' }, ...JINGOROU.slice(1)] })).warn, /%つき/);
  has(check(entry({ cardId: 'c19h-MR-aufieru' })).warn, /今の値=応援効果 \+34%.*新しい値=応援効果 \+30%/);
  assert.deepStrictEqual(check(entry({ cardId: 'c19h-MR-aufieru', stats: plain(OTHER) })).warn, []);
});

test('検査: 複数カードをまとめて検査し、重複と未知のカードはFAIL', () => {
  assert.deepStrictEqual(check({ cards: [entry(), entry({ cardId: 'c19h-MR-aufieru' })] }).fail, []);
  has(check({ cards: [entry(), entry()] }).fail, /同じカードが2回/);
  has(check({ cards: [entry({ cardId: 'zz-MR-none' })] }).fail, /未知cardId/);
  has(check({ cards: [] }).fail, /cards が空/);
});

test('検査: 効果つきJSONはstatsの有無どちらも通り、statsがあれば書き出しに入る', () => {
  const { stats, level, limitBreak, ...old } = { ...entry(), effects: [effect] };
  assert.deepStrictEqual(check(old).fail, []);
  assert.deepStrictEqual(Object.keys(toCmsPayload(old)), ['schemaVersion', 'source', 'cardId', 'sourceScreenshots', 'effects']);
  const both = { ...old, stats, level, limitBreak };
  assert.deepStrictEqual(check(both).fail, []);
  assert.deepStrictEqual(toCmsPayload(both).stats, JINGOROU);
  has(check({ ...both, level: '59/60' }).fail, /Lvが最大ではない/);
  has(check({ cardId: 'g3-MR-jingorou', effects: [] }).fail, /effects が空/);
});

// ---------------------------------------------------------------- GAS
function loadGas({ failOnWrite = 0, failRewrite = false } = {}) {
  const context = { console, JSON, Number, Object, String, Array, Date, Math, RegExp, Map, Set, isNaN, isFinite };
  vm.createContext(context);
  for (const file of ['20_assist.gs', '23_assist_hidden.gs', '24_assist_author.gs', '26_ability_capture.gs', '27_assist_stats.gs', '40_setup.gs']) {
    vm.runInContext(read(`_cms/gas/${file}`), context);
  }
  const row = (sourceOrder, cardId, name, cardType, stats, version) => ({
    sourceOrder, cardId, name, rarity: 'MR', aura: '緑', cardType, monType: '幻霊', image: `assist-cards/${cardId}.jpg`, event2: '調査中',
    releasedAt: '2026/08/14', accessoryStatus: 'yes', statsJson: JSON.stringify(stats), limitBreakJson: 'null', ratingsJson: 'null', explanation: '本文',
    formationsJson: '[]', sapoRefJson: 'null', version, updatedAt: 'old', updatedBy: 'seed', hidden: '', author: 'ぎん', contributors: '', createdAt: '', explanationUpdatedAt: '',
  });
  const headers = plain(context.ASST_HEADERS);
  const line = (name, object) => headers[name].map(key => (object[key] === undefined ? '' : object[key]));
  const grids = {
    cards: [headers.cards,
      line('cards', row(1, 'g3-MR-jingorou', 'ジンゴロウ', 'ジャッジ', [], 4)),
      line('cards', row(2, 'c0002-MR', 'アウフィエル', 'ジャッジ', OTHER, 7)),
      line('cards', row(3, 'c0003-MR', 'ガード役', 'ガード', [], 1))],
    assist_effects: [headers.assist_effects,
      line('assist_effects', { cardId: 'c0002-MR', effectId: 'c0002-MR-e01', name: '別カードの効果', description: '説明', unlockRank: '無凸', sortOrder: 1, conditional: 0 })],
    abilities: [headers.abilities],
  };
  const logs = [];
  let writes = 0;
  const sheetOf = name => ({
    getLastRow: () => grids[name].length,
    getRange: (r, c, rowCount = 1, columnCount = 1) => ({
      getValues: () => Array.from({ length: rowCount }, (_, i) => Array.from({ length: columnCount }, (_, j) => grids[name][r - 1 + i][c - 1 + j])),
      setValue: value => {
        writes += 1;
        if (writes === failOnWrite) throw new Error('書込み失敗');
        grids[name][r - 1][c - 1] = value;
      },
    }),
  });
  let locks = 0;
  Object.assign(context, {
    asstRequireUser_: () => ({ nickname: 'tester', role: 'admin' }),
    asstAcquireScriptLock_: () => { locks += 1; return {}; },
    asstReleaseScriptLock_: () => { locks -= 1; },
    asstSheet_: sheetOf,
    asstAppendLog_: (user, action, result, detail) => logs.push([action, result, detail]),
    asstRewriteSheet_: (name, values) => {
      grids[name] = [headers[name], ...values];
      if (failRewrite) { failRewrite = false; grids[name] = [headers[name]]; throw new Error('効果の書込み失敗'); }
    },
    monProfileUrlsByNickname_: () => ({}),
    SpreadsheetApp: { flush: () => {} },
    nowIso_: () => NOW,
  });
  const cell = (cardId, key) => grids.cards.find(item => item[1] === cardId)[headers.cards.indexOf(key)];
  return { gas: context, grids, logs, cell, locks: () => locks, writes: () => writes };
}
const bulk = (...entries) => toCmsPayload({ cards: entries });
const guard = () => entry({ cardId: 'c0003-MR', stats: plain(GUARD) });
const expected = { 'g3-MR-jingorou': 4, 'c0002-MR': 7, 'c0003-MR': 1 };

test('GAS: 確かめるは書き込まず、新規・上書き・変化なしと空のまま残るカードを返す', () => {
  const env = loadGas();
  const before = JSON.stringify(env.grids);
  const result = plain(env.gas.api_asstPreviewStats(bulk(entry(), entry({ cardId: 'c0002-MR' }))));
  assert.deepStrictEqual(result.results.map(item => item.kind), ['added', 'changed']);
  assert.deepStrictEqual(result.results[1].current, OTHER);
  assert.deepStrictEqual(result.empty.map(item => item.cardId), ['c0003-MR']);
  assert.strictEqual(plain(env.gas.api_asstPreviewStats(bulk(entry({ cardId: 'c0002-MR', stats: plain(OTHER).reverse() })))).results[0].kind, 'same');
  assert.strictEqual(JSON.stringify(env.grids), before);
});

test('GAS: まとめて保存すると、statsと保存の記録の4列だけが変わる', () => {
  const env = loadGas();
  const before = plain(env.grids);
  const result = env.gas.api_asstImportStats({ ...bulk(entry(), guard()), expected });
  assert.deepStrictEqual(plain(result.counts), { added: 2, changed: 0, same: 0 });
  const headers = before.cards[0];
  for (const index of [1, 2, 3]) {
    const changed = headers.filter((key, column) => env.grids.cards[index][column] !== before.cards[index][column]);
    assert.deepStrictEqual(changed, index === 2 ? [] : ['statsJson', 'version', 'updatedAt', 'updatedBy']);
  }
  assert.deepStrictEqual(JSON.parse(env.cell('g3-MR-jingorou', 'statsJson')), JINGOROU);
  assert.strictEqual(env.cell('g3-MR-jingorou', 'version'), 5);
  assert.deepStrictEqual(env.grids.assist_effects, before.assist_effects);
  assert.strictEqual(env.locks(), 0);
});

test('GAS: 1枚でも検査に落ちれば何も書かない', () => {
  for (const bad of [
    entry({ cardId: 'c0003-MR' }), entry(), entry({ cardId: 'zz' }), { ...guard(), level: '40/60' }, { ...guard(), level: '40/40', limitBreak: 0 },
    { ...guard(), stats: GUARD.slice(0, 2) }, { ...guard(), stats: [{ label: '初期親密度', value: '+60' }, ...GUARD.slice(1)] },
    { ...guard(), stats: [{ label: '応援効果', value: '30%' }, ...GUARD.slice(1)] },
  ]) {
    const env = loadGas();
    assert.throws(() => env.gas.api_asstImportStats({ ...bulk(entry(), bad), expected }));
    assert.strictEqual(env.writes(), 0);
    assert.strictEqual(env.locks(), 0);
  }
});

test('GAS: 登録済みの値は overwrite が無ければ変えず、確かめたあとの編集があれば止める', () => {
  const env = loadGas();
  const payload = { ...bulk(entry({ cardId: 'c0002-MR' }), guard()), expected };
  assert.throws(() => env.gas.api_asstImportStats(payload), /登録済みの値と違うカード.*アウフィエル/);
  assert.throws(() => env.gas.api_asstImportStats({ ...payload, overwrite: true, expected: { ...expected, 'c0003-MR': 0 } }), /他の編集/);
  assert.strictEqual(env.writes(), 0);
  assert.deepStrictEqual(plain(env.gas.api_asstImportStats({ ...payload, overwrite: true }).counts), { added: 1, changed: 1, same: 0 });
});

test('GAS: 途中で書込みに失敗したら、書いたぶんも元に戻す', () => {
  const env = loadGas({ failOnWrite: 6 });
  const before = plain(env.grids);
  assert.throws(() => env.gas.api_asstImportStats({ ...bulk(entry(), guard()), expected }), /すべて元に戻しました/);
  assert.deepStrictEqual(plain(env.grids), before);
  assert.deepStrictEqual(env.logs.map(log => log[1]), ['FAIL']);
});

const saved = { ...effect, effectId: 'g3-MR-jingorou-e01', sortOrder: 1 };
const both = (overrides = {}) => ({ cardId: 'g3-MR-jingorou', version: 4, effects: [saved], stats: plain(JINGOROU), ...overrides });

test('GAS: 効果とステータスをいっしょに保存し、別カードの効果は残す', () => {
  const env = loadGas();
  const result = env.gas.api_asstSaveEffectsAndStats(both());
  assert.strictEqual(result.count, 1);
  assert.deepStrictEqual(JSON.parse(env.cell('g3-MR-jingorou', 'statsJson')), JINGOROU);
  assert.deepStrictEqual(env.grids.assist_effects.slice(1).map(item => item[1]), ['c0002-MR-e01', 'g3-MR-jingorou-e01']);
});

test('GAS: 効果かステータスの片方が検査に落ちたら、両方とも書かない', () => {
  for (const bad of [
    both({ effects: [{ ...saved, unlockRank: '5凸' }] }), both({ effects: null }), both({ stats: GUARD }), both({ version: 3 }),
    both({ cardId: 'c0002-MR', version: 7, effects: [{ ...saved, effectId: 'c0002-MR-e01' }] }),
  ]) {
    const env = loadGas();
    const before = plain(env.grids);
    assert.throws(() => env.gas.api_asstSaveEffectsAndStats(bad));
    assert.deepStrictEqual(plain(env.grids), before);
    assert.strictEqual(env.locks(), 0);
  }
});

test('GAS: 効果の書込みに失敗したら、ステータスも効果も元に戻す', () => {
  const env = loadGas({ failRewrite: true });
  const before = plain(env.grids);
  assert.throws(() => env.gas.api_asstSaveEffectsAndStats(both()), /すべて元に戻しました/);
  assert.deepStrictEqual(plain(env.grids), before);
});

test('GAS: 従来の「効果を保存」は今までどおり動き、ステータスを変えない', () => {
  const env = loadGas();
  env.gas.api_asstSaveEffects({ cardId: 'g3-MR-jingorou', effects: [saved] });
  assert.strictEqual(env.grids.assist_effects.length, 3);
  assert.strictEqual(env.cell('g3-MR-jingorou', 'statsJson'), '[]');
  env.gas.api_asstSaveEffects({ cardId: 'g3-MR-jingorou', effects: [] });
  assert.deepStrictEqual(plain(env.grids.assist_effects[2].slice(0, 2)), ['g3-MR-jingorou', '']);
});

// ---------------------------------------------------------------- 画面
function loadUi(card) {
  // 画面の土台のidは常に、編集欄の中のidは今のinnerHTMLにあるものだけを返す（描き直すと入力は初期値に戻る）
  const statics = new Map();
  let dynamics = new Map();
  let html = '';
  const base = ['ui_assist.html'].map(file => read(`_cms/gas/${file}`).split('<script>')[0]).join('');
  const node = () => ({ innerHTML: '', textContent: '', value: '', checked: false, disabled: false, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelectorAll: () => [], querySelector: () => null });
  const editor = { ...node(), get innerHTML() { return html; }, set innerHTML(value) { html = value; dynamics = new Map(); } };
  const el = id => {
    if (id === 'asst_editor') return editor;
    const isStatic = base.includes(`id="${id}"`);
    if (!isStatic && !html.includes(`id="${id}"`)) return null;
    const store = isStatic ? statics : dynamics;
    if (!store.has(id)) {
      const textarea = html.match(new RegExp(`<textarea id="${id}"[^>]*?(?:'[^']*')?>([^<]*)</textarea>`));
      store.set(id, Object.assign(node(), { value: textarea ? textarea[1] : '' }));
    }
    return store.get(id);
  };
  const calls = [];
  const messages = [];
  const context = {
    console, Number, String, Array, Object, Map, Set, Promise, Date, RegExp, Math, JSON, isFinite, setTimeout() {}, clearTimeout() {},
    google: { script: { run: {} } },
    document: { body: node(), querySelectorAll: () => [], querySelector: () => null, createElement: node },
    el, esc: value => String(value == null ? '' : value).replace(/</g, '&lt;'), cmsLabel: value => value,
    setBusy() {}, show: (text, error) => messages.push([text, Boolean(error)]), confirm() { throw new Error('confirm() は使わない'); }, alert() {},
  };
  context.call = (name, args, done) => calls.push({ name, args: plain(args), done });
  vm.createContext(context);
  for (const file of ['ui_assist.html', 'ui_assist_stats.html']) {
    const source = read(`_cms/gas/${file}`);
    vm.runInContext(source.match(/<script>([\s\S]*)<\/script>/)[1], context, { filename: file });
  }
  context.ASST.cards = [card];
  context.asstOpenCard(card.cardId);
  calls.pop().done({ card, version: 4, effects: [], abilities: [] });
  context.ASST.tab = 'ocr';
  context.asstRenderEditor();
  return { ui: context, el, calls, messages };
}
const uiCard = stats => ({ cardId: 'g3-MR-jingorou', name: 'ジンゴロウ', rarity: 'MR', cardType: 'ジャッジ', stats, formations: [], ratings: null });
const pasted = JSON.stringify(toCmsPayload({ ...entry(), effects: [effect] }));
function paste(env, text) { env.el('asst_ocrPasteText').value = text; env.ui.asstPasteOcrJson(); }
const last = env => env.messages[env.messages.length - 1];

test('画面: statsつきJSONは今の値と並べて出し、反映と1回の保存で効果とステータスがいっしょに送られる', () => {
  const env = loadUi(uiCard([]));
  paste(env, pasted);
  assert.match(env.el('asst_editor').innerHTML, /今の値[\s\S]*応援効果[\s\S]*\+30%/);
  env.el('asst_ocrSourceConfirmed').checked = true;
  env.ui.asstApplyOcrCandidates();
  assert.strictEqual(env.ui.ASST.tab, 'effects');
  assert.match(env.el('asst_editor').innerHTML, /ステータス（未保存）[\s\S]*効果とステータスを保存/);
  env.ui.asstSaveEffects();
  assert.strictEqual(env.calls.length, 1);
  assert.strictEqual(env.calls[0].name, 'api_asstSaveEffectsAndStats');
  assert.deepStrictEqual(env.calls[0].args[0].stats, JINGOROU);
  assert.strictEqual(env.calls[0].args[0].version, 4);
});

test('画面: 登録済みの値と違うときは、選ぶまで反映できない。今の値のままなら効果だけを保存する', () => {
  const env = loadUi(uiCard(OTHER));
  paste(env, pasted);
  env.el('asst_ocrSourceConfirmed').checked = true;
  env.ui.asstApplyOcrCandidates();
  assert.match(last(env)[0], /登録済みの値と違います/);
  assert.strictEqual(env.ui.ASST.tab, 'ocr');
  env.ui.ASST.pendingStats.choice = 'keep';
  env.ui.asstApplyOcrCandidates();
  env.ui.asstSaveEffects();
  assert.strictEqual(env.calls[0].name, 'api_asstSaveEffects');
});

test('画面: 反映前のステータスが残っていれば、効果だけ・カードだけの保存を止める', () => {
  const env = loadUi(uiCard([]));
  paste(env, pasted);
  env.ui.asstSaveEffects();
  assert.match(last(env)[0], /まだ反映していないステータス/);
  env.ui.asstSaveCard();
  assert.match(last(env)[0], /まだ保存されていません/);
  assert.strictEqual(env.calls.length, 0);
  env.ui.asstOpenCard('g3-MR-jingorou');
  env.calls.pop().done({ card: uiCard([]), version: 4, effects: [], abilities: [] });
  assert.match(last(env)[0], /破棄しました/);
});

test('画面: statsの無い今までのJSONは従来どおりで、最大でないLvのstatsは拒否する', () => {
  const env = loadUi(uiCard([]));
  const old = JSON.parse(pasted);
  paste(env, JSON.stringify({ ...old, level: '40/40', limitBreak: 0 }));
  assert.match(last(env)[0], /4凸でLvが最大/);
  assert.strictEqual(env.ui.ASST.ocrCandidates.length, 0);
  for (const key of ['stats', 'level', 'limitBreak']) delete old[key];
  paste(env, JSON.stringify(old));
  assert.strictEqual(env.ui.ASST.ocrCandidates.length, 1);
  assert.strictEqual(env.ui.ASST.pendingStats, null);
});

test('画面: ステータスだけのJSONはまとめて取り込む画面へ回り、確認のチェックが無ければ保存しない', () => {
  const env = loadUi(uiCard([]));
  paste(env, JSON.stringify(bulk(entry())));
  assert.strictEqual(env.calls[0].name, 'api_asstPreviewStats');
  const result = { cardId: 'g3-MR-jingorou', name: 'ジンゴロウ', rarity: 'MR', cardType: 'ジャッジ', version: 4, current: OTHER, next: JINGOROU, kind: 'changed', warnings: [] };
  env.calls.pop().done({ ok: true, results: [result], empty: [] });
  assert.match(env.el('asst_editor').innerHTML, /上書き 1枚/);
  env.ui.asstRunStatsImport();
  assert.match(last(env)[0], /上書きしてよければ/);
  env.el('asst_statsOverwrite').checked = true;
  env.ui.asstRunStatsImport();
  assert.match(last(env)[0], /見比べた/);
  env.el('asst_statsConfirmed').checked = true;
  env.ui.asstRunStatsImport();
  assert.strictEqual(env.calls.length, 1);
  assert.deepStrictEqual([env.calls[0].name, env.calls[0].args[0].overwrite, env.calls[0].args[0].expected], ['api_asstImportStats', true, { 'g3-MR-jingorou': 4 }]);
});

let failed = 0;
for (const [label, fn] of cases) {
  try { fn(); console.log(`PASS ${label}`); }
  catch (error) { failed += 1; console.error(`FAIL ${label}: ${error.stack}`); }
}
console.log(`\nアシストカードのステータス取り込みテスト: ${cases.length - failed}/${cases.length} PASS`);
if (failed) process.exitCode = 1;
