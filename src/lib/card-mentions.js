'use strict';

// 「このカードの能力が登場するモンスター解説」の照合（P-013-1・build-spec 12-6）。
// カードのイベント能力の名前が、公開中のモンスター解説の本文に出てくる体を探す。
// ページの生成（build.js）と検査（scripts/verify.js 検査30）が同じ関数を使う。

const { abilityNameKey } = require('./ability-name-key');

const MIN_NAME_LENGTH = 4;
const MAX_MONSTERS = 12;

// 照合用の名前。全角・半角と空白をそろえ、末尾の段階（I〜IV）を除く
function baseNameKey(name) {
  return abilityNameKey(name).replace(/(?:IV|I{1,3})$/, '');
}

// 見出し用の名前。表記は残し、末尾の段階だけを除く
function baseName(name) {
  return String(name || '').trim().replace(/\s*(?:IV|I{1,3}|[Ⅰ-Ⅳ])$/, '');
}

// 実装日の比較用キー。YYYY-MM はその月の01日、空・不正は ''（後ろ）に回す
function releasedKey(value) {
  const text = String(value || '').trim().replace(/\//g, '-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return /^\d{4}-\d{2}$/.test(text) ? `${text}-01` : '';
}

function isPublicAbility(ability) {
  return ability.linkStatus === 'resolved' && ability.status === 'verified';
}

/**
 * monsters: [{ id, explanation, releasedAt }]（公開中の体だけを渡す）
 * 戻り値: cardId → [{ id, names }]。登場する能力の種類が多い順 → 実装日の新しい順 → ID順。0体のカードは入らない
 */
function findCardMentions(abilities, monsters) {
  const targets = monsters
    .filter(monster => String(monster.explanation || '').trim())
    .map(monster => ({ ...monster, text: abilityNameKey(monster.explanation) }));
  const allKeys = [...new Set(abilities.map(ability => baseNameKey(ability.name)))];

  const namesByCard = new Map();
  for (const ability of abilities.filter(isPublicAbility).sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (ability.source !== 'イベント') continue;
    const key = baseNameKey(ability.name);
    if (key.length < MIN_NAME_LENGTH) continue;
    if (!namesByCard.has(ability.cardId)) namesByCard.set(ability.cardId, new Map());
    const names = namesByCard.get(ability.cardId);
    if (!names.has(key)) names.set(key, baseName(ability.name));
  }

  // 「バーサーク」が別の能力「バーサークショット」の一部として出てくるだけの解説は数えない
  const idsByKey = new Map();
  const monstersMentioning = key => {
    if (!idsByKey.has(key)) {
      const longer = allKeys.filter(other => other !== key && other.includes(key))
        .sort((a, b) => b.length - a.length);
      idsByKey.set(key, new Set(targets
        .filter(monster => longer.reduce((text, other) => text.split(other).join('\n'), monster.text).includes(key))
        .map(monster => monster.id)));
    }
    return idsByKey.get(key);
  };

  const result = new Map();
  for (const [cardId, names] of namesByCard) {
    const hits = targets
      .map(monster => ({
        id: monster.id,
        releasedKey: releasedKey(monster.releasedAt),
        names: [...names].filter(([key]) => monstersMentioning(key).has(monster.id)).map(([, name]) => name),
      }))
      .filter(hit => hit.names.length)
      .sort((a, b) => b.names.length - a.names.length
        || b.releasedKey.localeCompare(a.releasedKey)
        || Number(a.id) - Number(b.id));
    if (hits.length) result.set(cardId, hits.map(({ id, names: matched }) => ({ id, names: matched })));
  }
  return result;
}

module.exports = { MAX_MONSTERS, MIN_NAME_LENGTH, baseName, baseNameKey, findCardMentions };
