/** アシストカードのステータス（cardsシートのstatsJson。3項目）のスクショ取り込み。P-014。20_assist.gsの100KB上限のため別ファイルに置く。
 *  Claudeがスクショから起こし scripts/check-assist-effect-payload.js --emit で検査したJSONを受け取る。入口は2つ:
 *    効果OCRタブ … 1枚ぶんの効果とステータスを api_asstSaveEffectsAndStats でいっしょに保存する
 *    ステータスをまとめて取り込む … 複数のカードを api_asstPreviewStats で確かめてから api_asstImportStats で全部書くか何も書かない
 *  規則は scripts/check-assist-effect-payload.js と同じ。書き換えるのは statsJson と保存の記録（version・updatedAt・updatedBy）だけ。 */
var ASST_STATS_PAYLOAD_KIND = 'lmf-assist-stats';
var ASST_STATS_MAX_CARDS = 200;
var ASST_STATS_MAX_LIMIT_BREAK = 4;
var ASST_STATS_WRITE_KEYS = ['statsJson', 'version', 'updatedAt', 'updatedBy'];

// ステータス3件を検査して {label, value} だけの形にそろえる。初期親密度は載せない決まり。「初期〇〇」の〇〇はカードタイプと同じ
function asstStatsNormalize_(stats, cardType, label) {
  if (!Array.isArray(stats) || stats.length !== 3) throw new Error(label + ': ステータスは3件ちょうどです（初期親密度は入れません）。');
  var rows = stats.map(function (row) {
    if (!row || typeof row !== 'object' || Object.keys(row).sort().join() !== 'label,value') throw new Error(label + ': ステータスの1件は label と value です。');
    return { label: asstText_(row.label).trim(), value: asstText_(row.value).trim() };
  });
  asstValidateStatRows_(rows, label);
  rows.forEach(function (row) {
    if (/[\s<>]/.test(row.label)) throw new Error(label + ': 項目名に空白・< > は使えません: ' + row.label);
    if (row.label === '初期親密度') throw new Error(label + ': 初期親密度は入れません。');
    if (/^初期/.test(row.label) && row.label !== '初期' + cardType) {
      throw new Error(label + ': 「' + row.label + '」がカードタイプ（' + cardType + '）と違います。');
    }
  });
  return rows;
}

// レベルで値が変わるので、4凸でLvが上限のスクショだけを正とする（凸が足りないと上限まで育てても最大値にならない）
function asstStatsAssertMaxLevel_(entry, label) {
  var match = asstText_(entry.level).match(/^(\d+)\/(\d+)$/);
  if (!match || match[1] !== match[2]) throw new Error(label + ': Lvが最大のスクショではありません（' + asstText_(entry.level) + '）。');
  if (entry.limitBreak !== ASST_STATS_MAX_LIMIT_BREAK) throw new Error(label + ': 4凸のスクショではありません。');
}

function asstStatsSame_(left, right) {
  return left.length === right.length && left.every(function (row) {
    return right.some(function (other) { return other.label === row.label && other.value === row.value; });
  });
}

function asstStatsLabelKey_(stats) {
  return stats.map(function (row) { return row.label; }).sort().join('・');
}

function asstStatsOfRow_(row) {
  return asstParseJsonCell_(row.statsJson, [], row.cardId + '/statsJson') || [];
}

// 止めるほどではない注意：項目の組が同じタイプの登録済みカードと違う・単位（%）が登録済みカードと違う
function asstStatsWarnings_(stats, row, rows) {
  var warnings = [];
  var registered = rows.filter(function (item) { return item.cardId !== row.cardId; }).map(function (item) {
    return { cardType: asstText_(item.cardType), stats: asstStatsOfRow_(item) };
  }).filter(function (item) { return item.stats.length === 3; });
  var sets = registered.filter(function (item) { return item.cardType === asstText_(row.cardType); })
    .map(function (item) { return asstStatsLabelKey_(item.stats); })
    .filter(function (key, index, all) { return all.indexOf(key) === index; });
  if (sets.length && sets.indexOf(asstStatsLabelKey_(stats)) < 0) {
    warnings.push('項目の組が登録済みの' + asstText_(row.cardType) + 'カード（' + sets.join(' または ') + '）と違います');
  }
  stats.forEach(function (stat) {
    var units = {};
    registered.forEach(function (item) {
      item.stats.forEach(function (other) { if (other.label === stat.label) units[/%$/.test(other.value) ? '%つき' : '%なし'] = true; });
    });
    var names = Object.keys(units);
    if (names.length === 1 && names[0] !== (/%$/.test(stat.value) ? '%つき' : '%なし')) {
      warnings.push(stat.label + ' は登録済みカードでは' + names[0] + 'です');
    }
  });
  return warnings;
}

// まとめて取り込むJSONを全件検査して、カードごとの判定（added / changed / same）を返す。1件でも違えば Error（シートは変えない）
function asstStatsEvaluate_(payload, rows) {
  payload = payload || {};
  if (payload.kind !== ASST_STATS_PAYLOAD_KIND || payload.schemaVersion !== 1 || !Array.isArray(payload.cards)) {
    throw new Error('ステータスの候補JSONではありません（kind: ' + ASST_STATS_PAYLOAD_KIND + ' / schemaVersion: 1 / cards が必要）。');
  }
  if (!payload.cards.length) throw new Error('cards が空です。');
  if (payload.cards.length > ASST_STATS_MAX_CARDS) throw new Error('一度に貼れるのは' + ASST_STATS_MAX_CARDS + '枚までです。');
  var byId = {};
  rows.forEach(function (row) { byId[row.cardId] = row; });
  var seen = {};
  return payload.cards.map(function (entry, index) {
    var cardId = asstText_(entry && entry.cardId);
    var row = byId[cardId];
    if (!row) throw new Error((index + 1) + '件目: カードが見つかりません: ' + cardId);
    var label = (index + 1) + '件目「' + row.name + '」';
    if (seen[cardId]) throw new Error(label + 'が ' + seen[cardId] + '件目と重複しています。');
    seen[cardId] = index + 1;
    asstStatsAssertMaxLevel_(entry, label);
    var next = asstStatsNormalize_(entry.stats, asstText_(row.cardType), label);
    var current = asstStatsOfRow_(row);
    return {
      cardId: cardId, name: asstText_(row.name), rarity: asstText_(row.rarity), cardType: asstText_(row.cardType),
      version: Number(row.version || 1), current: current, next: next,
      kind: !current.length ? 'added' : (asstStatsSame_(current, next) ? 'same' : 'changed'),
      warnings: asstStatsWarnings_(next, row, rows)
    };
  });
}

// 書き換えるのは statsJson・version・updatedAt・updatedBy の4つのセルだけ。途中で失敗したら、書いたぶんを全部元に戻して Error
function asstStatsWriteRows_(user, changes) {
  var sheet = asstSheet_(ASST_SHEET_CARDS);
  var updatedAt = nowIso_();
  var touched = [];
  function put(row, values) {
    ASST_STATS_WRITE_KEYS.forEach(function (key) {
      sheet.getRange(row._row, ASST_HEADERS[ASST_SHEET_CARDS].indexOf(key) + 1).setValue(values[key]);
    });
  }
  function restore() {
    touched.slice().reverse().forEach(function (row) { put(row, row); });
    SpreadsheetApp.flush();
  }
  try {
    changes.forEach(function (change) {
      touched.push(change.row);
      put(change.row, {
        statsJson: asstJsonCell_(change.stats), version: Number(change.row.version || 1) + 1,
        updatedAt: updatedAt, updatedBy: user.nickname
      });
    });
    SpreadsheetApp.flush();
  } catch (error) {
    asstStatsRestore_(user, restore, error);
  }
  return restore;
}

// 元に戻してから Error を投げる。戻せなかったときは、手で確かめる必要があることを伝える
function asstStatsRestore_(user, restore, error) {
  try { restore(); }
  catch (restoreError) {
    asstAppendLog_(user, 'save-stats', 'FAIL', '復旧失敗 ' + restoreError.message);
    throw new Error('保存に失敗し、元に戻すこともできませんでした。シートを手で確かめてください: ' + restoreError.message);
  }
  asstAppendLog_(user, 'save-stats', 'FAIL', error.message);
  throw new Error('保存に失敗したため、すべて元に戻しました: ' + error.message);
}

// 「ステータスをまとめて取り込む」の確かめる（読み取りだけ）。empty は、取り込んだあとも空のまま残るカード
function api_asstPreviewStats(payload) {
  asstRequireUser_();
  var rows = asstRows_(ASST_SHEET_CARDS);
  var results = asstStatsEvaluate_(payload, rows);
  var included = results.map(function (result) { return result.cardId; });
  var empty = rows.filter(function (row) {
    return row.cardId && included.indexOf(row.cardId) < 0 && !asstStatsOfRow_(row).length;
  }).map(function (row) { return { cardId: row.cardId, name: asstText_(row.name), rarity: asstText_(row.rarity) }; });
  return { ok: true, results: results, empty: empty };
}

// 「ステータスをまとめて取り込む」の保存。全件を検査してから、全部書くか何も書かない。
// expected は確かめたときの version。登録済みの値を変えるカードがあるときは overwrite: true が要る
function api_asstImportStats(payload) {
  var user = asstRequireUser_();
  payload = payload || {};
  var lock = asstAcquireScriptLock_();
  try {
    var rows = asstRows_(ASST_SHEET_CARDS);
    var results = asstStatsEvaluate_(payload, rows);
    var expected = payload.expected || {};
    results.forEach(function (result) {
      if (Number(expected[result.cardId]) !== result.version) {
        throw new Error('「' + result.name + '」は、確かめたあとに他の編集が保存されています。もう一度「確かめる」を押してください。');
      }
    });
    var changed = results.filter(function (result) { return result.kind === 'changed'; });
    if (changed.length && payload.overwrite !== true) {
      throw new Error('登録済みの値と違うカードがあります。今の値と見比べて、上書きの確認にチェックを入れてください: ' +
        changed.map(function (result) { return result.name; }).join('、'));
    }
    var byId = {};
    rows.forEach(function (row) { byId[row.cardId] = row; });
    var writes = results.filter(function (result) { return result.kind !== 'same'; });
    asstStatsWriteRows_(user, writes.map(function (result) { return { row: byId[result.cardId], stats: result.next }; }));
    var counts = { added: writes.length - changed.length, changed: changed.length, same: results.length - writes.length };
    asstAppendLog_(user, 'import-stats', 'PASS', '新規' + counts.added + ' 上書き' + counts.changed + ' 変化なし' + counts.same + ' ' +
      writes.map(function (result) { return result.cardId; }).join(' '));
    return { ok: true, counts: counts };
  } finally {
    asstReleaseScriptLock_(lock);
  }
}

// assist_effects シート全体の新しい中身を作る（検査だけで、書き込まない）。api_asstSaveEffects と共用。ロックの中で呼ぶ
function asstEffectSheetValues_(user, cardId, effects) {
  if (!Array.isArray(effects)) throw new Error('effectsは配列です。');
  var testDocs = asstBuildDocuments_();
  testDocs.effects.cards[cardId] = { status: effects.length ? 'verified' : 'draft', effects: effects };
  var issues = asstValidateDocuments_(testDocs.cards, testDocs.effects, testDocs.abilities)
    .filter(function (issue) { return issue.indexOf(cardId) >= 0 || effects.some(function (effect) { return issue.indexOf(effect.effectId) >= 0; }); });
  if (issues.length) throw new Error('効果検査FAIL: ' + issues.join(' / '));
  var timestamp = nowIso_();
  var replacement = effects.length ? effects.map(function (effect) {
    var activation = asstNormalizeEffectConditions_(effect.conditional, effect.conditions, effect.effectId);
    return [cardId, effect.effectId, effect.name, effect.description,
      effect.unlockRank, effect.sortOrder, timestamp, user.nickname,
      activation.conditional, activation.conditions === null ? '' : asstJsonCell_(activation.conditions)];
  }) : [[cardId, '', '', '', '', '', timestamp, user.nickname, 0, '']];
  return asstEffectRowsToValues_(asstRows_(ASST_SHEET_EFFECTS).filter(function (row) { return row.cardId !== cardId; })).concat(replacement);
}

function asstEffectRowsToValues_(rows) {
  return rows.map(function (row) {
    return ASST_HEADERS[ASST_SHEET_EFFECTS].map(function (header) { return row[header]; });
  });
}

// 効果OCRタブから反映した効果とステータスを、いっしょに保存する。どちらかが検査に落ちたら両方書かない
function api_asstSaveEffectsAndStats(payload) {
  var user = asstRequireUser_();
  payload = payload || {};
  var cardId = asstText_(payload.cardId);
  var lock = asstAcquireScriptLock_();
  try {
    var row = asstRows_(ASST_SHEET_CARDS).filter(function (item) { return item.cardId === cardId; })[0];
    if (!row) throw new Error('未知cardIdです。');
    if (Number(payload.version) !== Number(row.version || 1)) throw new Error('他の編集が保存済みです。読み込み直してください。');
    var stats = asstStatsNormalize_(payload.stats, asstText_(row.cardType), '「' + row.name + '」');
    var current = asstStatsOfRow_(row);
    var same = asstStatsSame_(current, stats);
    if (current.length && !same && payload.overwriteStats !== true) throw new Error('登録済みのステータスと違います。今の値と見比べて、新しい値にするか選んでください。');
    var values = asstEffectSheetValues_(user, cardId, payload.effects);
    var before = asstEffectRowsToValues_(asstRows_(ASST_SHEET_EFFECTS));
    var restoreStats = asstStatsWriteRows_(user, same ? [] : [{ row: row, stats: stats }]);
    try {
      asstRewriteSheet_(ASST_SHEET_EFFECTS, values);
      SpreadsheetApp.flush();
    } catch (error) {
      asstStatsRestore_(user, function () { asstRewriteSheet_(ASST_SHEET_EFFECTS, before); restoreStats(); }, error);
    }
    asstAppendLog_(user, 'save-effects-stats', 'PASS', cardId + ' effects=' + payload.effects.length + ' stats=' + (same ? '変化なし' : asstJsonCell_(stats)));
    return { ok: true, count: payload.effects.length, stats: stats };
  } finally {
    asstReleaseScriptLock_(lock);
  }
}
