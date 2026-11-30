/**
 * モンスター図鑑（ゲーム内「モンスター図鑑」の文章と、運営者の育成記録）。P-008-2。
 *
 * 正は src/data/_source/monster-zukan.tsv（1体1行）。scripts/import-monster-zukan-tsv.js が
 * src/data/monster-zukan.json を書き直し、build.js が詳細ページの「モンスター図鑑」節に出す。
 * 設計は docs/build-spec.md 5-14。
 *
 * - 図鑑の文章はゲームの表示のまま全文。書き換え・要約・言い換えをしない。改行はTSVでは「\n」と書く
 * - 育成記録（絆レベル・育成回数・累計賞金額）は3つ全部埋めるか全部空。運営者が育てた体だけ埋める
 * - 未所持の体は、図鑑の文章だけを他の人から受け取って入れる（育成記録は空、provider にその人の名前）
 */

const OWNER = '運営者';
const HEADER = ['id', 'name', 'text', 'bondLevel', 'raiseCount', 'totalPrize', 'capturedAt', 'provider'];
const BOND_PATTERN = /^(\d{1,3})(MAX)?$/;
const INT_PATTERN = /^\d{1,3}(,\d{3})*$|^\d+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseInt10(value) {
  return parseInt(String(value).replace(/,/g, ''), 10);
}

/** TSVの1行（オブジェクト）を monster-zukan.json の1件へ変換する。errors に理由を足す */
function rowToEntry(row, idsJson, errors) {
  const at = row._at || '';
  const id = row.id;
  const name = row.name;
  if (!/^\d{4}$/.test(id || '')) { errors.push(`${at}: id が4桁の数字ではない「${id}」`); return null; }
  const monster = idsJson.monsters.find(item => item.id === id);
  if (!monster) { errors.push(`${at}: id ${id} が monster-ids.json に無い`); return null; }
  if (monster.name !== name) {
    errors.push(`${at}: id ${id} は「${monster.name}」。name 列は「${name}」`);
    return null;
  }
  const text = String(row.text || '').split('\\n').map(line => line.trim()).join('\n');
  if (!text.replace(/\n/g, '').trim()) { errors.push(`${at}: 「${name}」の図鑑の文章が空`); return null; }
  if (/[<>]/.test(text)) errors.push(`${at}: 「${name}」の図鑑の文章に < > がある（HTMLは書かない）`);
  if (!DATE_PATTERN.test(row.capturedAt || '')) errors.push(`${at}: 「${name}」の capturedAt が YYYY-MM-DD ではない「${row.capturedAt}」`);
  const provider = String(row.provider || '').trim();
  if (!provider) errors.push(`${at}: 「${name}」の provider が空（自分で撮った体は「${OWNER}」）`);

  const entry = { id, name, text, capturedAt: row.capturedAt, provider };
  const record = [row.bondLevel, row.raiseCount, row.totalPrize].map(value => String(value || '').trim());
  const filled = record.filter(Boolean).length;
  if (filled === 3) {
    if (provider !== OWNER) errors.push(`${at}: 「${name}」の育成記録は運営者の記録だけを載せる（provider が「${provider}」）`);
    const bond = record[0].match(BOND_PATTERN);
    if (!bond) errors.push(`${at}: 「${name}」の bondLevel は「50」か「50MAX」の形「${record[0]}」`);
    if (!INT_PATTERN.test(record[1])) errors.push(`${at}: 「${name}」の raiseCount が整数ではない「${record[1]}」`);
    if (!INT_PATTERN.test(record[2])) errors.push(`${at}: 「${name}」の totalPrize が整数ではない「${record[2]}」`);
    if (bond) {
      entry.record = {
        bondLevel: parseInt(bond[1], 10),
        bondMax: Boolean(bond[2]),
        raiseCount: parseInt10(record[1]),
        totalPrize: parseInt10(record[2]),
      };
    }
  } else if (filled > 0) {
    errors.push(`${at}: 「${name}」の育成記録（絆レベル・育成回数・累計賞金額）は3つとも埋めるか、全部空にする（${filled}/3）`);
  }
  return entry;
}

/** TSVの文字列から DB を作る。{ db, errors } */
function buildDb(tsvText, idsJson, file = 'monster-zukan.tsv') {
  const errors = [];
  const lines = String(tsvText).replace(/^﻿/, '').split(/\r?\n/).filter(line => line.trim() !== '');
  if (!lines.length) return { db: null, errors: [`${file}: 中身がありません`] };
  const header = lines[0].split('\t').map(cell => cell.trim());
  if (header.join('\t') !== HEADER.join('\t')) {
    return { db: null, errors: [`${file}: ヘッダーが違う\n  期待: ${HEADER.join(' | ')}\n  実際: ${header.join(' | ')}`] };
  }
  const seen = new Map();
  const monsters = [];
  lines.slice(1).forEach((line, index) => {
    const cells = line.split('\t');
    const row = { _at: `${file}:${index + 2}` };
    HEADER.forEach((key, column) => { row[key] = (cells[column] || '').trim(); });
    if (cells.length > HEADER.length) errors.push(`${row._at}: 列が多い（${cells.length}列。文章にタブが入っていないか）`);
    const entry = rowToEntry(row, idsJson, errors);
    if (!entry) return;
    if (seen.has(entry.id)) { errors.push(`${row._at}: 「${entry.name}」が ${seen.get(entry.id)} と重複`); return; }
    seen.set(entry.id, row._at);
    monsters.push(entry);
  });
  monsters.sort((a, b) => a.id.localeCompare(b.id));
  const db = {
    schemaVersion: 1,
    note: 'ゲーム内「モンスター図鑑」の文章（全文・原文のまま）と運営者の育成記録。手で編集せず src/data/_source/monster-zukan.tsv を直して scripts/import-monster-zukan-tsv.js を実行する。',
    monsters,
  };
  return { db, errors };
}

function formatNumber(value) {
  return Number(value).toLocaleString('en-US');
}

function formatBond(record) {
  return `Lv.${record.bondLevel}${record.bondMax ? '（MAX）' : ''}`;
}

/** 「2026-11-15」→「2026年11月15日」 */
function formatDate(value) {
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : String(value);
}

module.exports = { OWNER, HEADER, rowToEntry, buildDb, formatNumber, formatBond, formatDate };
