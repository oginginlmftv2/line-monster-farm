/** 売却時（ハートを売却したときに得られるもの：プシュケー／プシュケーの粉末）。
 *  シート monster_sale が正（1体1行）で、モンスター公開のときに src/data/monster-sale.json として書き出す。
 *  規則はリポジトリの src/lib/monster-sale.js と同じ（verify.js 検査29が公開時にもう一度確かめる）。
 *  分かっていない体は行を持たない（選択を「未設定」にして保存すると行を消す）。
 *  GitHub送信は30_publish.gsだけに置く。ページへの出し方は docs/build-spec.md 5-11。 */
var SALE_SHEET = 'monster_sale';
var SALE_NOTE = '売却時（ハート売却で得られるもの）。CMSの monster_sale シートが正で、モンスター公開でGASが書き出す。手で編集しない。';
var SALE_OPTIONS = [
  { value: 'psyche', label: 'プシュケー' },
  { value: 'powder', label: 'プシュケーの粉末' }
];
var SALE_HEADERS = {};
SALE_HEADERS[SALE_SHEET] = ['id', 'name', 'sale', 'lastEditor', 'editedAt'];

function saleSheet_() {
  var sheet = book_().getSheetByName(SALE_SHEET);
  if (!sheet) throw new Error(SALE_SHEET + ' シートがありません。setup1_createSheets を実行してください。');
  return sheet;
}

function saleText_(value) {
  return String(value == null ? '' : value).trim();
}

function saleValid_(value) {
  return SALE_OPTIONS.some(function (option) { return option.value === value; });
}

function saleReadAll_() {
  var sheet = saleSheet_();
  var headers = SALE_HEADERS[SALE_SHEET];
  var width = Math.max(sheet.getLastColumn(), 1);
  var actual = sheet.getRange(1, 1, 1, width).getValues()[0].map(saleText_);
  if (actual.slice(0, headers.length).join('\0') !== headers.join('\0')) {
    throw new Error(SALE_SHEET + ' シートの列見出しが想定と異なります: ' + actual.join(', '));
  }
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues().map(function (row, index) {
    return {
      _row: index + 2,
      id: saleText_(row[0]) ? pad4_(saleText_(row[0])) : '',
      name: saleText_(row[1]),
      sale: saleText_(row[2]),
      lastEditor: saleText_(row[3]),
      editedAt: saleText_(row[4])
    };
  }).filter(function (row) { return row.id; });
}

// 確定したIDと名前は main の monster-ids.json が正（採番前の予測IDの体には入れさせない）
function saleMonsterNames_() {
  var source = asstFetchJson_(RAW_BASE + 'monster-ids.json');
  var byId = {};
  (source.monsters || []).forEach(function (monster) { byId[String(monster.id)] = String(monster.name); });
  return byId;
}

/** 入力1行を検査して { id, name, sale } にそろえる。規則は src/lib/monster-sale.js の normalizeDb と同じ。違えば Error */
function saleNormalizeRow_(input, namesById, where) {
  input = input || {};
  var id = saleText_(input.id);
  var name = saleText_(input.name);
  var sale = saleText_(input.sale);
  if (!/^\d{4}$/.test(id)) throw new Error(where + ': id が4桁の数字ではありません「' + id + '」');
  if (!namesById[id]) throw new Error(where + ': id ' + id + ' は公開済みのモンスターにありません（公開して採番が確定してから入れてください）');
  if (namesById[id] !== name) throw new Error(where + ': id ' + id + ' は「' + namesById[id] + '」です（入力は「' + name + '」）');
  if (!saleValid_(sale)) throw new Error(where + '「' + name + '」の売却時が不正です「' + sale + '」');
  return { id: id, name: name, sale: sale };
}

// 公開用の monster-sale.json。シートが無い・空なら null を返し、公開には含めない（setup前でもモンスター公開を止めない）
function saleBuildPublishText_() {
  var sheet = book_().getSheetByName(SALE_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = saleReadAll_();
  if (!rows.length) return null;
  var namesById = saleMonsterNames_();
  var seen = {};
  var monsters = rows.map(function (row) {
    var where = SALE_SHEET + ' の ' + row._row + ' 行目';
    if (seen[row.id]) throw new Error(where + ': ' + row.id + ' が ' + seen[row.id] + ' 行目と重複しています');
    seen[row.id] = row._row;
    return saleNormalizeRow_(row, namesById, where);
  });
  monsters.sort(function (a, b) { return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0); });
  return JSON.stringify({ schemaVersion: 1, note: SALE_NOTE, monsters: monsters }, null, 2) + '\n';
}

// 初回だけ、mainの monster-sale.json をシートへ取り込む。シートに行があれば何もしない（上書きしない）
function saleImportFromMain_() {
  var sheet = saleSheet_();
  if (sheet.getLastRow() >= 2) return SALE_SHEET + ' にはすでに行があります。取り込みは行いませんでした。';
  var doc = asstFetchJson_(RAW_BASE + 'monster-sale.json');
  var namesById = saleMonsterNames_();
  var editedAt = nowIso_();
  var seen = {};
  var values = (doc.monsters || []).map(function (entry, index) {
    var where = 'monster-sale.json の ' + (index + 1) + ' 件目';
    var row = saleNormalizeRow_(entry, namesById, where);
    if (seen[row.id]) throw new Error(where + ': ' + row.id + ' が重複しています');
    seen[row.id] = true;
    return [row.id, row.name, row.sale, 'import', editedAt];
  });
  if (!values.length) return 'monster-sale.json に行がありません。取り込みは行いませんでした。';
  sheet.getRange(2, 1, values.length, values[0].length).setNumberFormat('@').setValues(values);
  return SALE_SHEET + ' に ' + values.length + ' 行を取り込みました。';
}

function saleLock_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('他の保存処理と重なりました。少し待ってからやり直してください。');
  return lock;
}

function salePublicRow_(row) {
  return row ? { id: row.id, name: row.name, sale: row.sale, lastEditor: row.lastEditor, editedAt: row.editedAt } : null;
}

// モンスター編集画面の「売却時」欄
function api_saleGet(id) {
  requireScope_('monster');
  id = saleText_(id);
  var row = saleReadAll_().filter(function (item) { return item.id === id; })[0];
  return { row: salePublicRow_(row), options: SALE_OPTIONS };
}

// 保存。sale が空（未設定）なら行を消す。baseEditedAt は開いたときの editedAt（行が無ければ空）
function api_saleSave(payload) {
  var user = requireScope_('monster');
  if (!user.nickname) throw new Error('membersシートのニックネームが空です。');
  payload = payload || {};
  var id = saleText_(payload.id);
  var unset = saleText_(payload.sale) === '';
  var row = unset ? null : saleNormalizeRow_(payload, saleMonsterNames_(), '売却時');
  var lock = saleLock_();
  try {
    var current = saleReadAll_().filter(function (item) { return item.id === id; })[0] || null;
    if (saleText_(payload.baseEditedAt) !== (current ? current.editedAt : '')) {
      throw new Error('他の人がこの体の売却時を更新しています。画面を読み込み直してください。');
    }
    if (unset) {
      if (current) saleSheet_().deleteRow(current._row);
      return { ok: true, row: null };
    }
    var editedAt = nowIso_();
    var values = [[row.id, row.name, row.sale, user.nickname, editedAt]];
    var sheet = saleSheet_();
    if (current) sheet.getRange(current._row, 1, 1, values[0].length).setNumberFormat('@').setValues(values);
    else sheet.getRange(sheet.getLastRow() + 1, 1, 1, values[0].length).setNumberFormat('@').setValues(values);
    return { ok: true, row: { id: row.id, name: row.name, sale: row.sale, lastEditor: user.nickname, editedAt: editedAt } };
  } finally {
    lock.releaseLock();
  }
}
