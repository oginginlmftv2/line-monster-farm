/**
 * 売却時（ハートを売却したときに得られるもの）。
 *
 * 正はCMS（GAS管理画面）の monster_sale シート（1体1行）。モンスター公開でGASが
 * src/data/monster-sale.json を書き出し、build.js が詳細ページの基礎データ「特徴」の最後の項目に出す。
 * 基礎データのある体だけに出す（基礎データの無い体は、JSONにあっても出さない）。
 * 同じ規則を _cms/gas/71_sale.gs にも持つ。ここを変えたら GAS も同じPRで直す。
 *
 * - 値は2択：psyche（プシュケー）・powder（プシュケーの粉末）。分かっていない体は行を持たない（ページにも出さない）
 */

const NOTE = '売却時（ハート売却で得られるもの）。CMSの monster_sale シートが正で、モンスター公開でGASが書き出す。手で編集しない。';
const OPTIONS = [
  { value: 'psyche', label: 'プシュケー' },
  { value: 'powder', label: 'プシュケーの粉末' },
];
const LABELS = Object.fromEntries(OPTIONS.map(option => [option.value, option.label]));

/** monster-sale.json を規則に通して作り直す。{ db, errors }。元と JSON.stringify が一致すれば形も規則も正しい */
function normalizeDb(db, idsJson, file = 'monster-sale.json') {
  if (!db || !Array.isArray(db.monsters)) return { db: null, errors: [`${file}: monsters が配列ではない`] };
  const errors = [];
  const seen = new Set();
  const monsters = [];
  db.monsters.forEach((entry, index) => {
    const at = `${file} monsters[${index}]`;
    const id = String(entry && entry.id || '');
    const name = String(entry && entry.name || '');
    const sale = String(entry && entry.sale || '');
    const monster = /^\d{4}$/.test(id) ? idsJson.monsters.find(item => item.id === id) : null;
    if (!monster) { errors.push(`${at}: id「${id}」が monster-ids.json に無い`); return; }
    if (monster.name !== name) { errors.push(`${at}: id ${id} は「${monster.name}」。name は「${name}」`); return; }
    if (!LABELS[sale]) { errors.push(`${at}: 「${name}」の sale が不正「${sale}」（${OPTIONS.map(option => option.value).join(' / ')}）`); return; }
    if (seen.has(id)) { errors.push(`${at}: 「${name}」が重複`); return; }
    seen.add(id);
    monsters.push({ id, name, sale });
  });
  monsters.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { db: { schemaVersion: 1, note: NOTE, monsters }, errors };
}

module.exports = { NOTE, OPTIONS, LABELS, normalizeDb };
