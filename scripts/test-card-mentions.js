#!/usr/bin/env node
/** カード詳細の著者の行（src/lib/byline.js）と、能力が登場するモンスター解説の照合（src/lib/card-mentions.js）を確認する。 */

const assert = require('assert');
const { renderByline } = require('../src/lib/byline');
const { baseName, findCardMentions } = require('../src/lib/card-mentions');

const ability = (cardId, name, extra = {}) => ({
  cardId, name, source: 'イベント', linkStatus: 'resolved', status: 'verified', sortOrder: 1, ...extra,
});
const monster = (id, explanation, releasedAt = '') => ({ id, explanation, releasedAt });
const idsOf = (result, cardId) => (result.get(cardId) || []).map(hit => hit.id);

// 照合: 全角・半角と段階（I〜IV）の違いを越え、登場する種類の多い順 → 新しい順に並ぶ
let result = findCardMentions([
  ability('a', 'リュージンチェイサー II'), ability('a', '俺は喰らう者だ IV', { sortOrder: 2 }),
], [
  monster('1001', '「リュージンチェイサーⅡ」が合う', '2025-01'),
  monster('1002', 'リュージンチェイサー', '2026/05/01'),
  monster('1003', 'リュージンチェイサーと「俺は喰らう者だⅣ」', '2024-01-01'),
  monster('1004', '関係のない解説'),
]);
assert.deepStrictEqual(idsOf(result, 'a'), ['1003', '1002', '1001']);
assert.deepStrictEqual(result.get('a')[0].names, ['リュージンチェイサー', '俺は喰らう者だ']);

// 4文字未満・閃き・未確認の能力は照合しない。0体のカードは入らない
result = findCardMentions([
  ability('b', '超底力 I'), ability('c', '海岸急所狙い', { source: '閃き' }), ability('d', 'ドラフト能力', { status: 'draft' }),
], [monster('1001', '超底力 海岸急所狙い ドラフト能力')]);
assert.strictEqual(result.size, 0);

// 別の能力名の一部として出てくるだけの解説は数えない
result = findCardMentions([ability('e', 'バーサーク'), ability('f', 'バーサークショット')], [
  monster('1001', '「バーサークショット」が強い'), monster('1002', '「バーサーク」と「バーサークショット」'),
]);
assert.deepStrictEqual(idsOf(result, 'e'), ['1002']);
assert.deepStrictEqual(idsOf(result, 'f'), ['1001', '1002']);
assert.strictEqual(baseName('消せない過去Ⅱ'), '消せない過去');

// 著者の行: 日付が空なら出さない。解説か著者が無ければ行ごと出さない
assert.strictEqual(renderByline({ explanation: '本文', author: 'ぎん', authorUrl: '/profile.html' }, '../'),
  '<p class="byline">著者：<a href="../profile.html">ぎん</a></p>');
assert.strictEqual(renderByline({ explanation: '本文', author: 'ぎん', contributors: ['ソラシド'], updatedAt: '2026-12-20' }, '../'),
  '<p class="byline">著者：ぎん（加筆：ソラシド） ／ 2026年12月20日 更新</p>');
assert.strictEqual(renderByline({ explanation: '', author: 'ぎん' }, '../'), '');
assert.strictEqual(renderByline({ explanation: '本文' }, '../'), '');

console.log('OK');
