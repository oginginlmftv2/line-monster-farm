/** モンスター図鑑（ゲーム内「モンスター図鑑」の文章と運営者の育成記録）。P-008-4。
 *  シート monster_zukan が正で、モンスター公開のときに src/data/monster-zukan.json として書き出す。
 *  規則はリポジトリの src/lib/monster-zukan.js と同じ（verify.js 検査28が公開時にもう一度確かめる）。
 *  GitHub送信は30_publish.gsだけに置く。ページへの出し方は docs/build-spec.md 5-14。 */
var ZUKAN_SHEET = 'monster_zukan';
var ZUKAN_OWNER = '運営者';
var ZUKAN_NOTE = 'ゲーム内「モンスター図鑑」の文章（全文・原文のまま）と運営者の育成記録。CMSの monster_zukan シートが正で、モンスター公開でGASが書き出す。手で編集しない。';
var ZUKAN_PAYLOAD_KIND = 'lmf-monster-zukan';
var ZUKAN_LIMITS = { text: 1000, provider: 40, importRows: 500 };
var ZUKAN_HEADERS = {};
ZUKAN_HEADERS[ZUKAN_SHEET] = ['id', 'name', 'text', 'bondLevel', 'raiseCount', 'totalPrize', 'capturedAt', 'provider', 'providerConsentAt', 'lastEditor', 'editedAt'];

function zukanSheet_() {
  var sheet = book_().getSheetByName(ZUKAN_SHEET);
  if (!sheet) throw new Error(ZUKAN_SHEET + ' シートがありません。setup1_createSheets を実行してください。');
  return sheet;
}

function zukanText_(value) {
  return String(value == null ? '' : value).trim();
}

// シートの日付セルは Date で返ることがあるので YYYY-MM-DD にそろえる
function zukanDateCell_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, tz_(), 'yyyy-MM-dd');
  }
  return zukanText_(value);
}

function zukanReadAll_() {
  var sheet = zukanSheet_();
  var headers = ZUKAN_HEADERS[ZUKAN_SHEET];
  var width = Math.max(sheet.getLastColumn(), 1);
  var actual = sheet.getRange(1, 1, 1, width).getValues()[0].map(zukanText_);
  if (actual.slice(0, headers.length).join('\0') !== headers.join('\0')) {
    throw new Error(ZUKAN_SHEET + ' シートの列見出しが想定と異なります: ' + actual.join(', '));
  }
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues().map(function (row, index) {
    return {
      _row: index + 2,
      id: zukanText_(row[0]) ? pad4_(zukanText_(row[0])) : '',
      name: zukanText_(row[1]),
      text: String(row[2] == null ? '' : row[2]),
      bondLevel: zukanText_(row[3]),
      raiseCount: zukanText_(row[4]),
      totalPrize: zukanText_(row[5]),
      capturedAt: zukanDateCell_(row[6]),
      provider: zukanText_(row[7]),
      providerConsentAt: zukanText_(row[8]),
      lastEditor: zukanText_(row[9]),
      editedAt: zukanText_(row[10])
    };
  }).filter(function (row) { return row.id; });
}

// 確定したIDと名前は main の monster-ids.json が正（採番前の予測IDの体には入れさせない）
function zukanMonsterNames_() {
  var source = asstFetchJson_(RAW_BASE + 'monster-ids.json');
  var byId = {};
  (source.monsters || []).forEach(function (monster) { byId[String(monster.id)] = String(monster.name); });
  return byId;
}

/** 入力1行を検査して、シートに書く形（文字列。text は改行を残し各行の前後空白を除く・賞金額はカンマなし）にそろえる。
 *  規則は src/lib/monster-zukan.js の rowToEntry と同じ。違えば Error */
function zukanNormalizeRow_(input, namesById, where) {
  input = input || {};
  var id = zukanText_(input.id);
  var name = zukanText_(input.name);
  if (!/^\d{4}$/.test(id)) throw new Error(where + ': id が4桁の数字ではありません「' + id + '」');
  if (!namesById[id]) throw new Error(where + ': id ' + id + ' は公開済みのモンスターにありません（公開して採番が確定してから入れてください）');
  if (namesById[id] !== name) throw new Error(where + ': id ' + id + ' は「' + namesById[id] + '」です（入力は「' + name + '」）');
  var label = where + '「' + name + '」';
  var text = String(input.text == null ? '' : input.text).replace(/\r\n?/g, '\n').split('\n')
    .map(function (line) { return line.trim(); }).join('\n');
  if (!text.replace(/\n/g, '').trim()) throw new Error(label + 'の図鑑の文章が空です');
  if (/[<>]/.test(text)) throw new Error(label + 'の図鑑の文章に < > は入れられません（HTMLは書かない）');
  if (/\t/.test(text)) throw new Error(label + 'の図鑑の文章にタブは入れられません');
  if (text.length > ZUKAN_LIMITS.text) throw new Error(label + 'の図鑑の文章は' + ZUKAN_LIMITS.text + '字までです');
  var capturedAt = zukanText_(input.capturedAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(capturedAt)) throw new Error(label + 'の撮影日は YYYY-MM-DD で入れてください「' + capturedAt + '」');
  if (capturedAt > today_()) throw new Error(label + 'の撮影日に未来の日付は入れられません');
  var provider = zukanText_(input.provider);
  if (!provider) throw new Error(label + 'の提供者が空です（自分で撮った体は「' + ZUKAN_OWNER + '」）');
  if (/[<>\t\n]/.test(provider)) throw new Error(label + 'の提供者に < > ・タブ・改行は入れられません');
  if (provider.length > ZUKAN_LIMITS.provider) throw new Error(label + 'の提供者は' + ZUKAN_LIMITS.provider + '字までです');

  var record = [input.bondLevel, input.raiseCount, input.totalPrize].map(zukanText_);
  var filled = record.filter(Boolean).length;
  if (filled > 0 && filled < 3) throw new Error(label + 'の育成記録（絆レベル・育成回数・累計賞金額）は3つとも埋めるか、全部空にしてください');
  if (filled === 3) {
    if (provider !== ZUKAN_OWNER) throw new Error(label + 'の育成記録は運営者の記録だけを載せます（提供者が「' + provider + '」）');
    if (!/^\d{1,3}(MAX)?$/.test(record[0])) throw new Error(label + 'の絆レベルは「50」か「50MAX」の形で入れてください「' + record[0] + '」');
    [1, 2].forEach(function (index) {
      if (!/^\d{1,3}(,\d{3})*$|^\d+$/.test(record[index])) throw new Error(label + 'の' + (index === 1 ? '育成回数' : '累計賞金額') + 'が整数ではありません「' + record[index] + '」');
      record[index] = String(parseInt(record[index].replace(/,/g, ''), 10));
    });
  }
  return { id: id, name: name, text: text, bondLevel: record[0], raiseCount: record[1], totalPrize: record[2], capturedAt: capturedAt, provider: provider };
}

/** シートの1行を monster-zukan.json の1件にする（キーの順は src/lib/monster-zukan.js と同じ） */
function zukanEntry_(row) {
  var entry = { id: row.id, name: row.name, text: row.text, capturedAt: row.capturedAt, provider: row.provider };
  if (row.bondLevel) {
    var bond = row.bondLevel.match(/^(\d{1,3})(MAX)?$/);
    entry.record = {
      bondLevel: parseInt(bond[1], 10),
      bondMax: Boolean(bond[2]),
      raiseCount: parseInt(row.raiseCount, 10),
      totalPrize: parseInt(row.totalPrize, 10)
    };
  }
  return entry;
}

// 公開用の monster-zukan.json。シートが無い・空なら null を返し、公開には含めない（setup前でもモンスター公開を止めない）
function zukanBuildPublishText_() {
  var sheet = book_().getSheetByName(ZUKAN_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = zukanReadAll_();
  if (!rows.length) return null;
  var namesById = zukanMonsterNames_();
  var seen = {};
  var monsters = rows.map(function (row) {
    var where = ZUKAN_SHEET + ' の ' + row._row + ' 行目';
    if (seen[row.id]) throw new Error(where + ': ' + row.id + ' が ' + seen[row.id] + ' 行目と重複しています');
    seen[row.id] = row._row;
    return zukanEntry_(zukanNormalizeRow_(row, namesById, where));
  });
  monsters.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
  return JSON.stringify({ schemaVersion: 1, note: ZUKAN_NOTE, monsters: monsters }, null, 2) + '\n';
}

function zukanRowValues_(row, consentAt, editor, editedAt) {
  return [row.id, row.name, row.text, row.bondLevel, row.raiseCount, row.totalPrize, row.capturedAt, row.provider, consentAt, editor, editedAt];
}

function zukanPublicRow_(row) {
  return {
    id: row.id, name: row.name, text: row.text, bondLevel: row.bondLevel, raiseCount: row.raiseCount, totalPrize: row.totalPrize,
    capturedAt: row.capturedAt, provider: row.provider, providerConsentAt: row.providerConsentAt, lastEditor: row.lastEditor, editedAt: row.editedAt
  };
}

// 初回だけ、mainの monster-zukan.json をシートへ取り込む。シートに行があれば何もしない（上書きしない）
function zukanImportFromMain_() {
  var sheet = zukanSheet_();
  if (sheet.getLastRow() >= 2) return ZUKAN_SHEET + ' にはすでに行があります。取り込みは行いませんでした。';
  var doc = asstFetchJson_(RAW_BASE + 'monster-zukan.json');
  var namesById = zukanMonsterNames_();
  var editedAt = nowIso_();
  var values = (doc.monsters || []).map(function (entry, index) {
    var record = entry.record;
    var row = zukanNormalizeRow_({
      id: entry.id, name: entry.name, text: entry.text,
      bondLevel: record ? String(record.bondLevel) + (record.bondMax ? 'MAX' : '') : '',
      raiseCount: record ? String(record.raiseCount) : '',
      totalPrize: record ? String(record.totalPrize) : '',
      capturedAt: entry.capturedAt, provider: entry.provider
    }, namesById, 'monster-zukan.json の ' + (index + 1) + ' 件目');
    // 取り込み前の提供者（運営者以外）は、TSVへ入れた時点で責任者が了解を取っている
    return zukanRowValues_(row, row.provider === ZUKAN_OWNER ? '' : 'import', 'import', editedAt);
  });
  if (!values.length) return 'monster-zukan.json に行がありません。取り込みは行いませんでした。';
  sheet.getRange(2, 1, values.length, values[0].length).setNumberFormat('@').setValues(values);
  return ZUKAN_SHEET + ' に ' + values.length + ' 行を取り込みました。';
}

// 1行を書く（あれば上書き・無ければ末尾に足す）。ロックの中で呼ぶ
function zukanWriteRow_(row, current, consent, user, editedAt) {
  var consentAt = '';
  if (row.provider !== ZUKAN_OWNER) {
    if (consent) consentAt = editedAt;
    else if (current && current.provider === row.provider && current.providerConsentAt) consentAt = current.providerConsentAt;
    else throw new Error('「' + row.name + '」の提供者「' + row.provider + '」は運営者ではありません。名前を載せることを本人が了解済みか確かめ、確認にチェックを入れてください。');
  }
  var values = [zukanRowValues_(row, consentAt, user.nickname, editedAt)];
  var sheet = zukanSheet_();
  if (current) sheet.getRange(current._row, 1, 1, values[0].length).setNumberFormat('@').setValues(values);
  else sheet.getRange(sheet.getLastRow() + 1, 1, 1, values[0].length).setNumberFormat('@').setValues(values);
  return { id: row.id, name: row.name, text: row.text, bondLevel: row.bondLevel, raiseCount: row.raiseCount, totalPrize: row.totalPrize,
    capturedAt: row.capturedAt, provider: row.provider, providerConsentAt: consentAt, lastEditor: user.nickname, editedAt: editedAt };
}

function zukanLock_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('他の保存処理と重なりました。少し待ってからやり直してください。');
  return lock;
}

function zukanUser_() {
  var user = requireScope_('monster');
  if (!user.nickname) throw new Error('membersシートのニックネームが空です。');
  return user;
}

function api_zukanList() {
  requireScope_('monster');
  var rows = zukanReadAll_();
  rows.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
  return { rows: rows.map(zukanPublicRow_), owner: ZUKAN_OWNER, today: today_() };
}

function api_zukanGet(id) {
  requireScope_('monster');
  id = zukanText_(id);
  var row = zukanReadAll_().filter(function (item) { return item.id === id; })[0];
  return { row: row ? zukanPublicRow_(row) : null, owner: ZUKAN_OWNER, today: today_() };
}

// モンスター編集画面の「図鑑」欄。baseEditedAt は開いたときの editedAt（新規は空）
function api_zukanSave(payload) {
  var user = zukanUser_();
  payload = payload || {};
  var row = zukanNormalizeRow_(payload, zukanMonsterNames_(), '図鑑');
  var lock = zukanLock_();
  try {
    var current = zukanReadAll_().filter(function (item) { return item.id === row.id; })[0] || null;
    if (zukanText_(payload.baseEditedAt) !== (current ? current.editedAt : '')) {
      throw new Error('他の人がこの体の図鑑を更新しています。画面を読み込み直してください。');
    }
    return { ok: true, row: zukanWriteRow_(row, current, payload.consent === true, user, nowIso_()) };
  } finally {
    lock.releaseLock();
  }
}

function api_zukanDelete(payload) {
  zukanUser_();
  payload = payload || {};
  var id = zukanText_(payload.id);
  var lock = zukanLock_();
  try {
    var current = zukanReadAll_().filter(function (item) { return item.id === id; })[0];
    if (!current) throw new Error('この体の図鑑はシートにありません。');
    if (zukanText_(payload.baseEditedAt) !== current.editedAt) {
      throw new Error('他の人がこの体の図鑑を更新しています。画面を読み込み直してください。');
    }
    zukanSheet_().deleteRow(current._row);
    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

// 「図鑑」タブの候補JSON貼り付け（scripts/check-zukan-payload.js --emit の出力）。全行を検査してから、全部書くか何も書かない
function api_zukanImport(payload) {
  var user = zukanUser_();
  payload = payload || {};
  if (payload.kind !== ZUKAN_PAYLOAD_KIND || payload.schemaVersion !== 1 || !Array.isArray(payload.rows)) {
    throw new Error('図鑑の候補JSONではありません（kind: ' + ZUKAN_PAYLOAD_KIND + ' / schemaVersion: 1 / rows が必要）。');
  }
  if (!payload.rows.length) throw new Error('rows が空です。');
  if (payload.rows.length > ZUKAN_LIMITS.importRows) throw new Error('一度に貼れるのは' + ZUKAN_LIMITS.importRows + '体までです。');
  var namesById = zukanMonsterNames_();
  var seen = {};
  var rows = payload.rows.map(function (input, index) {
    var row = zukanNormalizeRow_(input, namesById, (index + 1) + '件目');
    if (seen[row.id]) throw new Error((index + 1) + '件目: 「' + row.name + '」が ' + seen[row.id] + '件目と重複しています');
    seen[row.id] = index + 1;
    return row;
  });
  var lock = zukanLock_();
  try {
    var byId = {};
    zukanReadAll_().forEach(function (item) { byId[item.id] = item; });
    // 書く前に、提供者の了解をまとめて確かめる（途中で止まって一部だけ書かれるのを防ぐ）
    rows.forEach(function (row) {
      var current = byId[row.id];
      var keepsConsent = current && current.provider === row.provider && current.providerConsentAt;
      if (row.provider !== ZUKAN_OWNER && payload.consent !== true && !keepsConsent) {
        throw new Error('「' + row.name + '」の提供者「' + row.provider + '」は運営者ではありません。名前を載せることを本人が了解済みか確かめ、確認にチェックを入れてください。');
      }
    });
    var editedAt = nowIso_();
    var counts = { added: 0, updated: 0, unchanged: 0 };
    rows.forEach(function (row) {
      var current = byId[row.id] || null;
      var same = current && ['name', 'text', 'bondLevel', 'raiseCount', 'totalPrize', 'capturedAt', 'provider'].every(function (key) { return current[key] === row[key]; });
      if (same) { counts.unchanged++; return; }
      zukanWriteRow_(row, current, payload.consent === true, user, editedAt);
      if (current) counts.updated++; else counts.added++;
    });
    return { ok: true, counts: counts };
  } finally {
    lock.releaseLock();
  }
}
