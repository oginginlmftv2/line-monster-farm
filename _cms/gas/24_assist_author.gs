/** アシストカードの解説の著者・加筆・公開日・更新日（cardsシートの末尾4列。P-013-1）。20_assist.gsの100KB上限のため別ファイルに置く。
 *  シートの updatedAt は行全体の保存日時なので、解説の更新日は explanationUpdatedAt に分けて持つ。
 *  公開データ（assist-cards.json）へは author / authorUrl / contributors / createdAt / updatedAt として、解説があるカードにだけ書く。 */

var ASST_AUTHOR_HEADERS = ['author', 'contributors', 'createdAt', 'explanationUpdatedAt'];
var ASST_AUTHOR_NAME_MAX = 30;
// 既存の解説98枚の著者は「ぎん」（2026-12-17 責任者）。対象は決めた時点のmainにあった解説だけに限る
var ASST_AUTHOR_BACKFILL_NAME = 'ぎん';
var ASST_AUTHOR_BACKFILL_URL = 'https://raw.githubusercontent.com/oginginlmftv2/line-monster-farm/1cbe9cbfc077a83124cebec72aabc4738e5360b1/src/data/assist-cards.json';

// シートの日付セル（Dateに変わっていることがある）を YYYY-MM-DD にそろえる
function asstAuthorDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd');
  }
  return asstText_(value).trim().replace(/\//g, '-');
}

function asstContributorNames_(value) {
  var names = Array.isArray(value) ? value : asstText_(value).split(/[,、]/);
  return names.map(function (name) { return asstText_(name).trim(); })
    .filter(function (name, index, all) { return name && all.indexOf(name) === index; });
}

function asstAuthorName_(value, label) {
  var name = asstText_(value).trim();
  if (name.length > ASST_AUTHOR_NAME_MAX) throw new Error(label + 'は1人' + ASST_AUTHOR_NAME_MAX + '文字以下です。');
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) throw new Error(label + 'に改行・タブ・制御文字は使えません。');
  return name;
}

// 1回の実行でmembersシートを読むのは1度だけにする（カード全件の書き出しで毎回読まない）
var asstAuthorProfiles_ = null;
function asstAuthorUrl_(author) {
  if (!asstAuthorProfiles_) asstAuthorProfiles_ = monProfileUrlsByNickname_();
  return asstAuthorProfiles_[author] || '';
}

function asstWithAuthor_(card, row) {
  if (!card.explanation.trim()) return card;
  var author = asstText_(row.author).trim();
  var contributors = asstContributorNames_(row.contributors);
  var createdAt = asstAuthorDate_(row.createdAt);
  var updatedAt = asstAuthorDate_(row.explanationUpdatedAt);
  if (author) {
    card.author = author;
    var authorUrl = asstAuthorUrl_(author);
    if (authorUrl) card.authorUrl = authorUrl;
  }
  if (contributors.length) card.contributors = contributors;
  if (createdAt) card.createdAt = createdAt;
  if (updatedAt) card.updatedAt = updatedAt;
  return card;
}

function asstRequireAuthorColumns_() {
  var sheet = asstSheet_(ASST_SHEET_CARDS);
  var column = ASST_HEADERS[ASST_SHEET_CARDS].indexOf(ASST_AUTHOR_HEADERS[0]) + 1;
  var last = column + ASST_AUTHOR_HEADERS.length - 1;
  var found = sheet.getMaxColumns() < last ? [] : sheet.getRange(1, column, 1, ASST_AUTHOR_HEADERS.length).getValues()[0];
  if (found.map(function (value) { return asstText_(value).trim(); }).join() !== ASST_AUTHOR_HEADERS.join()) {
    throw new Error('cards シートに著者の列がありません。GASエディタで setup5_upgradeAssistCardAuthorColumns を実行してください。');
  }
}

// 改行の形と前後の空白の違いは、本文の変更に数えない（編集欄を通すだけで変わることがある）
function asstExplanationKey_(value) {
  return asstText_(value).replace(/\r\n?/g, '\n').trim();
}

// 保存時の著者・日付。更新日は解説の本文が変わったときだけ、公開日は解説が空から書かれたときだけ今日にする。
// 古い画面は author / contributors を送らないので、未指定なら今の値を保つ
function asstAuthorUpdate_(card, row) {
  asstRequireAuthorColumns_();
  var before = asstExplanationKey_(row.explanation);
  var after = asstExplanationKey_(card.explanation);
  var update = {
    author: asstText_(row.author).trim(),
    contributors: asstContributorNames_(row.contributors).join(', '),
    createdAt: asstAuthorDate_(row.createdAt),
    explanationUpdatedAt: asstAuthorDate_(row.explanationUpdatedAt)
  };
  // 解説が無いカードには著者も日付も持たせない
  if (!after) return { author: '', contributors: '', createdAt: '', explanationUpdatedAt: '' };
  if (card.author !== undefined) {
    update.author = asstAuthorName_(card.author, '著者');
    if (!update.author) throw new Error('解説があるカードは、著者を入れてください。');
  }
  if (card.contributors !== undefined) {
    update.contributors = asstContributorNames_(card.contributors).map(function (name) {
      return asstAuthorName_(name, '加筆');
    }).filter(function (name) { return name !== update.author; }).join(', ');
  }
  if (after !== before) {
    if (!before) update.createdAt = today_();
    update.explanationUpdatedAt = today_();
  }
  return update;
}

// 著者・加筆の入力候補（membersのニックネーム）
function api_asstAuthorNames() {
  asstRequireUser_();
  return monMemberNames_();
}

// cardsシートの末尾へ4列を足し、既存98枚の解説に著者「ぎん」を入れる。公開日は記録が無いので空のままにする。
// 何度実行しても、著者が入っている行は変えない
function asstUpgradeCardAuthorColumns_() {
  var lock = asstAcquireScriptLock_();
  try {
    var sheet = asstSheet_(ASST_SHEET_CARDS);
    var message = appendMissingHeaderColumns_(sheet, ASST_SHEET_CARDS, ASST_HEADERS[ASST_SHEET_CARDS], '');
    var column = ASST_HEADERS[ASST_SHEET_CARDS].indexOf(ASST_AUTHOR_HEADERS[0]) + 1;
    // 日付がシートの日付型へ変わらないよう、文字列の書式にする
    sheet.getRange(2, column, Math.max(sheet.getMaxRows() - 1, 1), ASST_AUTHOR_HEADERS.length).setNumberFormat('@');
    var targets = {};
    asstFetchJson_(ASST_AUTHOR_BACKFILL_URL).cards.forEach(function (card) {
      if (asstText_(card.explanation).trim()) targets[card.cardId] = true;
    });
    var filled = 0;
    var rest = [];
    asstRows_(ASST_SHEET_CARDS).forEach(function (row) {
      if (!asstText_(row.explanation).trim() || asstText_(row.author).trim()) return;
      if (!targets[row.cardId]) { rest.push(row.cardId); return; }
      sheet.getRange(row._row, column).setValue(ASST_AUTHOR_BACKFILL_NAME);
      filled++;
    });
    return message + '\n著者「' + ASST_AUTHOR_BACKFILL_NAME + '」を' + filled + '枚に入れました（対象 ' + Object.keys(targets).length + '枚）。' +
      (rest.length ? '\n★著者が未設定の解説があります。カード編集で入れてください: ' + rest.join(', ') : '');
  } finally {
    asstReleaseScriptLock_(lock);
  }
}
