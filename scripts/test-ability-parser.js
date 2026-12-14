#!/usr/bin/env node
/** 能力説明文パーサの確認。合意したルール（docs/ability-scoring-design.md）を固定する。 */

const assert = require('assert');
const p = require('../src/lib/ability-parser');

const parse = (name, description) => p.parseAbility({ abilityId: 'test', name, description });
const atoms = line => line.effects.map(e => e.atom);

// --- 系列と評価対象（I→II、III→IV は上位のみ。II と IV は並列。序破急は3つとも）
{
  const group = p.markSuperseded([
    parse('抗えぬ宿命を追え I', 'x'), parse('抗えぬ宿命を追え II', 'x'),
    parse('抗えぬ宿命を追え III', 'x'), parse('抗えぬ宿命を追え IV', 'x'),
    parse('古代トチカのちから・序', 'x'), parse('古代トチカのちから・破', 'x'), parse('古代トチカのちから・急', 'x'),
    parse('単発能力', 'x'), parse('二段目だけ II', 'x'),
  ]);
  const by = Object.fromEntries(group.map(g => [g.name, g.superseded]));
  assert.deepStrictEqual(by, {
    '抗えぬ宿命を追え I': true, '抗えぬ宿命を追え II': false, '抗えぬ宿命を追え III': true, '抗えぬ宿命を追え IV': false,
    '古代トチカのちから・序': false, '古代トチカのちから・破': false, '古代トチカのちから・急': false,
    '単発能力': false, '二段目だけ II': false,
  });
}

// --- 適用条件（hard）：自身オーラ／モン類／血統、または・かつ
{
  assert.deepStrictEqual(p.classifyBracket('自身赤'), { kind: 'apply', value: { aura: ['赤'], mon: [], blood: [], op: null, raw: '自身赤' } });
  assert.deepStrictEqual(p.classifyBracket('怪物').value.mon, ['怪物']);
  const or = p.classifyBracket('自身赤または主血統ガリ').value;
  assert.deepStrictEqual([or.aura, or.blood, or.op], [['赤'], ['ガリ'], 'or']);
  const or2 = p.classifyBracket('青またはアーク種').value;
  assert.deepStrictEqual([or2.aura, or2.blood, or2.op], [['青'], ['アーク'], 'or']);
  assert.strictEqual(p.classifyBracket('相手黒').kind, 'opponent', '相手依存は適用条件ではない');
  assert.strictEqual(p.classifyBracket('序盤').kind, 'time');
  assert.strictEqual(p.classifyBracket('雪山').kind, 'terrain');
  assert.strictEqual(p.classifyBracket('強撃Lv1').kind, 'grant', '付与バフは条件ではない');
  assert.strictEqual(p.classifyBracket('被ダメ-20%<20秒>').kind, 'grant');
}

// --- 例題：抗えぬ宿命を追え II（ユーザー確認済みの読み）
{
  const a = parse('抗えぬ宿命を追え II', '[青またはアーク種]＜かしこさ＞技命中時、次の効果を発動<br>・ちからの＜２０％＞をかしこさに加算<br>・かしこさ＜１０％＞で＜１回＞追撃<br>・[有利]の時、[被ダメ－２０％＜２０秒＞]を付与＜１回＞');
  assert.deepStrictEqual(a.apply.aura, ['青']);
  assert.deepStrictEqual(a.apply.blood, ['アーク']);
  assert.strictEqual(a.lines[0].trigger, '技命中時');
  assert.strictEqual(a.lines[0].skillCond.type, 'かしこさ');
  assert.deepStrictEqual(atoms(a.lines[1]), ['ステ変換']);
  assert.strictEqual(a.lines[1].effects[0].value, 20);
  // ＜1回＞が追撃に隣接 → ヒット数（毎回）。回数制限ではない
  assert.deepStrictEqual(atoms(a.lines[2]), ['追撃']);
  assert.strictEqual(a.lines[2].effects[0].value, 10);
  assert.strictEqual(a.lines[2].hits, 1);
  assert.strictEqual(a.lines[2].limit, undefined);
  // 行末の＜1回＞ → 試合中1回。付与バフの中身も原子として取れる
  assert.strictEqual(a.lines[3].limit, 1);
  assert.deepStrictEqual(a.lines[3].conditions.stance, ['有利']);
  assert.deepStrictEqual(atoms(a.lines[3]), ['被ダメ低下']);
  assert.strictEqual(a.lines[3].effects[0].granted, true);
  assert.strictEqual(a.lines[3].effects[0].duration, 20);
  assert.strictEqual(a.status, 'full', JSON.stringify(a.lines.map(l => l.residual)));
}

// --- 「追撃を＜1回＞与える」もヒット数（合意済み）
{
  const a = parse('スプーキーチェイサー II', '・丈夫さ＜１０％＞の追撃を＜１回＞与える');
  assert.strictEqual(a.lines[0].hits, 1);
  assert.strictEqual(a.lines[0].limit, undefined);
  const b = parse('モノダスチェイサー II', '・かしこさステの＜５％＞で追撃＜３回＞');
  assert.strictEqual(b.lines[0].hits, 3);
  const c = parse('重撃', '[魔族]ちから技命中時、連撃Lv1×1回');
  assert.strictEqual(c.lines[0].hits, 1);
  assert.deepStrictEqual(atoms(c.lines[0]), ['連撃']);
}

// --- 行末の＜N回＞は発動回数制限、秒数は継続
{
  const a = parse('x', '[前半]＜白＞技命中時、【シールド】を破壊＜１回＞');
  assert.strictEqual(a.lines[0].limit, 1);
  assert.deepStrictEqual(atoms(a.lines[0]), ['シールド破壊']);
  assert.strictEqual(a.lines[0].skillCond.aura, '白');
  // 「、さらに」の後ろは別の行（後ろの条件が前の効果にかからない。前の条件は ability-score.js が引き継ぐ）
  const b = parse('x', '完全回避Lv2＜１回＞、さらに被ダメブロックLv2＜２０秒＞＜１回＞');
  assert.strictEqual(b.lines.length, 2);
  assert.strictEqual(b.lines[0].limit, 1);
  assert.deepStrictEqual(atoms(b.lines[0]), ['完全回避']);
  assert.ok(/^さらに/.test(b.lines[1].raw));
  assert.strictEqual(b.lines[1].limit, 1);
  assert.strictEqual(b.lines[1].duration, 20);
  assert.deepStrictEqual(atoms(b.lines[1]), ['被ダメブロック']);
}

// --- 技条件（soft）：＜赤＞技は適用条件ではなく skillCond
{
  const a = parse('x', '＜オーラ赤＞技命中時、展開中のシールドを破壊＜１回＞');
  assert.strictEqual(a.apply, null);
  assert.strictEqual(a.lines[0].skillCond.aura, '赤');
  const b = parse('x', '[自身青] R4以上のオーラ技発動時、次の効果が発動');
  assert.strictEqual(b.lines[0].skillCond.rank, 4);
  assert.strictEqual(b.lines[0].trigger, '技発動時');
}

// --- ステ上昇は stats で大分類が決まる
{
  const a = parse('x', '[魔族]回避ステータスを３％上昇');
  assert.deepStrictEqual(atoms(a.lines[0]), ['ステ上昇']);
  assert.deepStrictEqual(a.lines[0].effects[0].stats, ['回避']);
  assert.deepStrictEqual(p.categoriesOf(a), ['回避・防御']);
  const b = parse('x', 'ライフを除く全ステータスを１０％上昇');
  assert.deepStrictEqual(p.categoriesOf(b).sort(), ['命中', '回避・防御', '火力']);
  const c = parse('x', '[自身黒][序盤]ライフの１０％を攻撃ステータスに加算');
  assert.deepStrictEqual(p.categoriesOf(c), ['火力']);
}

// --- 状況条件（散文）
{
  const a = parse('x', '[自身青][序盤]相手よりかしこさが高いと、命中率上昇Lv2');
  assert.ok(a.lines[0].conditions.compare);
  assert.deepStrictEqual(a.lines[0].conditions.time, ['序盤']);
  const b = parse('x', '残りライフが少ないほど攻撃ステータス上昇＜最大２０％＞');
  assert.ok(b.lines[0].conditions.life);
  assert.strictEqual(b.lines[0].effects[0].value, 20);
}

// --- 抽出できない行は residual に残り、status が落ちる
{
  const a = parse('超本気', '[状態変化]相手ライフが少ない時、一定時間さまざま強化され、効果終了後、虚脱状態になる');
  assert.notStrictEqual(a.status, 'full');
  assert.ok(a.lines[0].residual.length > 0);
}

// --- 第2段の読み直し（2026-09-27。docs/ability-scoring-design.md 3-1）
// 仮ビルドで見つかった読み違いを1件ずつ固定する。能力追加で語彙を触るときはここが壊れないことを確かめる
{
  const line = s => p.parseLine(p.normalize(s));
  const eff = s => line(s).effects.map(e => [e.atom, e.value, e.unit]);
  // ダメージ上昇系：特殊・追撃だけ・%表記・相手に付与・自分の被ダメ上昇（デメリット）
  assert.deepStrictEqual(eff('・特殊与ダメ<+10%>'), [['与ダメ上昇', 10, '%']]);
  assert.deepStrictEqual(eff('追撃与ダメ<+25%>'), [['与ダメ上昇', 25, '%']]);
  assert.deepStrictEqual(eff('相手に被ダメ上昇8%<20秒><1回>'), [['相手被ダメ上昇', 8, '%']]);
  assert.deepStrictEqual(eff('・残りライフが多いほど被ダメージ上昇<最大40%>'), [['自身被ダメ上昇', 40, '%']]);
  // 「AとB」は両方に効く
  assert.deepStrictEqual(eff('・命中と回避ステ<+10%>').map(e => e[0]), ['ステ上昇', 'ステ上昇']);
  assert.deepStrictEqual(eff('[前半]命中率と回避率<+30%>').map(e => e[0]).sort(), ['命中率上昇', '回避率上昇']);
  assert.deepStrictEqual(eff('・[有利]クリ率とクリダメ<+8%>').map(e => e[0]).sort(), ['クリダメ上昇', 'クリ率上昇']);
  // 累積の上限は上限の値で持つ
  const passion = line('・5以上のガッツダメージを受ける度に自身の回避ステータスと丈夫さステータス＜＋１０％＞＜最大＋４０％＞');
  assert.deepStrictEqual(passion.effects.map(e => [e.stats[0], e.value]), [['回避', 40], ['丈夫さ', 40]]);
  assert.deepStrictEqual(passion.conditions.stack, ['度に']);
  // 適用条件が並ぶと「かつ」、直前が「相手」なら相手の条件
  const both = line('[無機][自身黒]バトル開始時、次の効果を発動');
  assert.strictEqual(both.apply.and.length, 2);
  const rip = line('間合い適性SS以上または相手[創造]時連撃ダメージ無効');
  assert.strictEqual(rip.apply, null);
  assert.deepStrictEqual(rip.conditions.opponent, ['相手創造']);
  assert.deepStrictEqual(atoms(rip), ['無効化・解除']);
  // 相手<オーラ緑>技は相手の技の色（自分の技条件ではない）
  const rose = line('[序盤]相手<オーラ緑>技発動後、回避25%分の【シールド】を展開する<20秒><1回>');
  assert.strictEqual(rose.skillCond.aura, undefined);
  assert.ok(rose.conditions.opponentAura);
  // 「最大ライフ<20%>以上の被ダメ軽減」はライフ条件ではなく被ダメカット
  const cut = line('・[前半]最大ライフ<20%>以上の被ダメ軽減');
  assert.strictEqual(cut.conditions.life, undefined);
  assert.deepStrictEqual(eff('・[前半]最大ライフ<20%>以上の被ダメ軽減'), [['被ダメ低下', 20, '%']]);
  // 見出しのトリガーが2つ：先が見出しの効果、後ろが後続行
  const lupinus = line('[自身緑または獣族]バトル開始時、回避ステ<+400>、技回避時、次の効果');
  assert.deepStrictEqual([lupinus.trigger, lupinus.childTrigger], ['バトル開始時', '回避時']);
  // 一定時間は20秒、相手技命中時は被ダメ時
  assert.strictEqual(line('[状態変化]優勢のとき、一定時間回避率と被ダメが上昇し消費ガッツが低下').duration, 20);
  assert.strictEqual(line('[自身黄]相手技命中時、次の技にちからステータスの10%の追撃ダメージ').trigger, '被ダメ時');
  // 段階・ランダム・相手の行動不能・間合い適性に応じて
  assert.deepStrictEqual(line('・3回：自身に[完全回避Lv4]').conditions.stage, ['3回：']);
  assert.ok(line('[自身白]<白>技発動時、自身に次の効果をランダムで付与<3回>').conditions.random);
  assert.ok(line('[怪物]相手が技使用・移動のいずれか不可の時、次の効果').conditions.opponentDisabled);
  assert.strictEqual(line('[自身黒][序盤]間合い適性に応じて最大ライフの割合で特殊ダメージカット').skillCond.aptitude, 'S以上');
  // 名前の付いた間合いの適性（ライラックの花）と、複数の間合いの技（新緑オーバーライズ）。「近距離適性効果上昇」は条件ではない
  assert.deepStrictEqual(line('・零または近距離適性がS以上の時、全ステータス<+30%>と[業物Lv6]').skillCond.aptitudeRanges, ['零', '近']);
  assert.strictEqual(line('[自身青]近距離適性効果上昇Lv2').skillCond.aptitudeRanges, undefined);
  const farMid = line('[自身緑][序盤]遠距離または中距離技命中時、クリ率上昇Lv6').skillCond;
  assert.deepStrictEqual([farMid.range, farMid.ranges], ['中距離', ['遠', '中']]);
  assert.deepStrictEqual(line('[自身白]<零距離>技発動時、発動技と次の技が必中Lv1かつ与ダメ上昇Lv2<1回>').skillCond.ranges, ['零']);
  // 1つのステを複数のステへ加算、自身のステ低下はデメリット
  assert.deepStrictEqual(eff('・自身の丈夫さステ<-20%>'), [['自身ステ低下', 20, '%']]);
  assert.deepStrictEqual(atoms(line('・丈夫さステの<13%>をちから、かしこさ、命中、回避ステに加算')), ['ステ変換']);
  // 「攻撃ステ上昇<最大+40%>」の短い書き方（威力全開）
  assert.deepStrictEqual(eff('・バトル中の技の発動回数に応じて攻撃ステ上昇<最大+40%>'), [['ステ上昇', 40, '%']]);
  // 「<有利>技発動時」の有利は状況条件、相手に付与する [丈夫さ<-30%>] は相手のステ低下（料理人 II）
  assert.deepStrictEqual(line('[怪物]<有利>技発動時、次の効果が発動').conditions.stance, ['有利']);
  assert.deepStrictEqual(eff('・相手に[丈夫さ<-30%><20秒>]を付与<1回>'), [['相手ステ低下', 30, '%']]);
  // 「、さらに」「>さらに」は別の行
  assert.strictEqual(parse('x', '回避25%分の【シールド】を展開する<20秒><1回>さらに自身[有利]の時、その技に対し完全回避Lv2<1回>').lines.length, 2);
  // 2026-09-30 追加分（ブギースペル・ブギーブロック・昏き満月の祝福・光香む常闇の衣・[自身青]不屈）
  assert.deepStrictEqual(eff('・特殊与ダメ上昇<+20%>').map(e => e[0]), ['与ダメ上昇']);
  assert.strictEqual(line('・特殊与ダメ上昇<+20%>').effects[0].text, '特殊与ダメ上昇<+20%>');
  assert.deepStrictEqual(eff('・相手の攻撃ステ<-30%>'), [['相手ステ低下', 30, '%']]);
  assert.deepStrictEqual(eff('・自身の攻撃ステ<+30%>'), [['ステ上昇', 30, '%']]);
  assert.deepStrictEqual(eff('・ライフステ<30%>の【シールド】展開[最大値+200]'), [['シールド展開', 30, '%']]);
  assert.deepStrictEqual(eff('・このシールド展開中、ライフステ<10%>を攻撃ステ加算'), [['攻撃ステ加算', 10, '%']]);
  assert.deepStrictEqual(eff('[自身青][終盤]ライフ30%未満時、最大ライフ20%以上の被ダメージをカットする'), [['被ダメ低下', 20, '%']]);
  assert.deepStrictEqual(eff('・[オーラ有利]自身が受ける継続ダメージ軽減<50%>'), [['被ダメ低下', 50, '%']]);
  assert.strictEqual(line('・[相手サイズ小]この能力の効果量2倍').amplify, 2);
  assert.strictEqual(line('・[有利]この効果の効果時間<+15秒>').extendDuration, 15);
  // 「<赤>技を受けた時」の色は相手の技。自分の技条件にしない
  const boogie = line('[前半][自身青]<赤>技を受けた時、自身に次の効果<20秒><1回>');
  assert.strictEqual(boogie.skillCond.aura, undefined);
  assert.deepStrictEqual([boogie.conditions.opponentAura, boogie.trigger], [['相手赤技'], '被ダメ時']);
  // 「追撃の回数<1回>につき」は累積で、発動回数制限ではない（ワルキューレアペンド）
  const valk = line('・バトル中に自身が発動した追撃の回数<1回>につき攻撃ステ<+30%>');
  assert.strictEqual(valk.limit, undefined);
  assert.ok(valk.conditions.stack);
  assert.strictEqual(line('・通常/追撃/連撃ダメージを受けたときライフ1で耐える<1回>').residual, '');
}

// --- オーガマ（2026-10-14）：「<青>または<無>技」は技の色の条件、「、[有利]時さらに」は条件の違う2つの効果
{
  const chaser = parse('オーガマチェイサー II', '[前半][創造]技命中時、次の効果<br>・ダメージ＜１０％＞の追撃＜１回＞<br>・＜青＞または＜無＞技時、シールド破壊＜２回＞<br>・[有利]かしこさステ＜１０％＞で追撃＜３回＞');
  const brk = chaser.lines.find(l => atoms(l).includes('シールド破壊'));
  assert.strictEqual(brk.skillCond.aura, '青または無');
  assert.strictEqual(brk.residual, '');
  const fatal = parse('オーガマフェイタル II', '[前半][創造]自身に次の効果<br>・クリティカル確定＜１回＞<br>・クリ率＜＋２０％＞、[有利]時さらに＜＋３０％＞<br>・[有利]クリティカル時、クリダメ＜＋５０％＞');
  const crit = fatal.lines.filter(l => l.effects.some(e => e.atom === 'クリ率上昇'));
  assert.deepStrictEqual(crit.map(l => [l.effects[0].value, !!l.conditions.stance]), [[20, false], [30, true]]);
}

// --- ゴジラ・キングギドラ（2026-11-01）：3回目の必中とオーラ有利時の段階上げは行を分ける。「丈夫さ<30%>無視」は相手の丈夫さ
{
  const zettai = parse('絶対負けない！ II', '[自身黄][前半]技発動時、命中率＜＋２０％＞＜２回＞、３回目の技発動時に必中Lv3＜１回＞、オーラ有利時は３回目必中Lv5＜１回＞');
  assert.deepStrictEqual(zettai.lines.map(l => [atoms(l).join(), l.limit, l.skillCond.stance || null, l.residual]), [['命中率上昇', 2, null, ''], ['必中', 1, null, ''], ['必中', 1, 'オーラ有利', '']]);
  const mitsu = parse('三つ首の破壊獣 II', '[自身黄][前半]オーラ技命中時、次の効果<br>・相手のライフステ＜１０％＞を攻撃ステに加算<br>・丈夫さ＜３０％＞無視');
  assert.deepStrictEqual(mitsu.lines.slice(1).map(l => [atoms(l).join(), l.residual]), [['攻撃ステ加算', ''], ['相手ステ低下', '']]);
  // 読み替えは採点だけ。ページに出す本文（normalize）はゲームの書き方のまま
  assert.ok(/3回目必中Lv5/.test(p.normalize('技発動時、命中率＜＋２０％＞＜２回＞、３回目の技発動時に必中Lv3＜１回＞、オーラ有利時は３回目必中Lv5＜１回＞')));
  assert.ok(/丈夫さ<30%>無視/.test(p.normalize('・丈夫さ＜３０％＞無視')));
  const mitsu2 = parse('三つ首の破壊獣 II', '・相手に[移動速度低下＜２０％＞]を付与＜３回＞＜２０秒＞');
  assert.deepStrictEqual(atoms(mitsu2.lines[0]), ['相手移動速度低下']);
  // シールド阻害は「技でダメージを与えた時」。IVの加算は相手がシールドを張ったときだけ（相手の条件で、自分のシールドではない）
  const roar = parse('轟き渡る咆哮 IV', '[自身黒]バトル中、次の効果<br>・技でダメージを与えた時、相手のシールド阻害＜１００％＞＜２０秒＞＜１回＞<br>・[後半]阻害したシールドの合計耐久値を攻撃ステータス加算＜最大２０００まで＞');
  assert.deepStrictEqual(roar.lines.slice(1).map(l => [atoms(l).join(), l.trigger, l.residual]), [['シールド阻害', '技命中時', ''], ['ステ上昇', null, '']]);
  assert.deepStrictEqual(roar.lines[2].conditions.opponentShield, ['相手シールド展開中']);
}

// --- クリスマスタフェス（2026-11-30）：被ダメ無効・軽減無視・継続ダメージ・モン類LvNごと・「、[有利]時は」
{
  const kyoku = parse('極彩色の守護者 II', '[創造][前半]技を受けたとき、次の効果<br>・[序盤]相手が命中させた最初の技に被ダメ無効＜１回＞<br>・[自身黄]追撃被ダメ軽減＜２０％＞、[有利]時は追撃被ダメ軽減＜５０％＞');
  assert.deepStrictEqual(kyoku.lines.slice(1).map(l => [atoms(l).join(), (l.conditions.stance || []).join(), l.residual]), [['被ダメ無効', '', ''], ['被ダメ低下', '', ''], ['被ダメ低下', '有利', '']]);
  const sora = parse('空飛ぶ配達員 II', '・[有利]相手のダメ軽減と追撃ダメ軽減効果を＜５０％＞無視');
  assert.deepStrictEqual(sora.lines.map(l => [atoms(l).join(), l.effects[0].value]), [['軽減無視', 50]]);
  const yugen = parse('幽玄なる鱗翅 II', '・相手に＜２秒＞ごとに最大ライフ＜２％＞の継続ダメージ＜６秒＞');
  assert.deepStrictEqual(yugen.lines.map(l => [atoms(l).join(), l.effects[0].value]), [['継続ダメージ', 6]]);
  const kiyo = parse('キヨシアディション II', '[後半][魔族]自身のモン類Lv4ごとに次の効果<br>・命中ステータス＜＋６０＞＜最大＋４８０＞');
  assert.deepStrictEqual(kiyo.lines[0].conditions.monLevelPer, ['自身のモン類Lv4ごとに']);
  assert.deepStrictEqual([atoms(kiyo.lines[1]).join(), kiyo.lines[1].capPt, kiyo.lines[1].residual], ['ステ上昇', 480, '']);
  const kiryu = parse('３式機龍〈改〉 II', '・[前半]被ダメブロック＜２０％＞、被ガッツダメと被クリティカル率＜－３５％＞');
  assert.deepStrictEqual(atoms(kiryu.lines[0]).sort(), ['クリ無効', 'ガッツダメ低下', '被ダメブロック'].sort());
}

// --- クリスマス神殿祭（2026-12-14）：相手の命中率ぶんの被ダメブロック・被クリティカル率
{
  const bell = parse('ベルブロック II', '[前半][自身緑]相手技発動時、次の効果<br>・相手の命中率＜５０％＞分を自身の被ダメブロックの軽減率に変換<br>・被クリティカル率＜－８０％＞<br>・次に自身が発動する技に[業物Lv8]付与＜１回＞');
  assert.deepStrictEqual(bell.lines.slice(1, 3).map(l => [atoms(l).join(), l.effects[0].value, l.residual]), [['被ダメブロック', 50, ''], ['クリ無効', 80, '']]);
}

console.log('test-ability-parser: OK');
