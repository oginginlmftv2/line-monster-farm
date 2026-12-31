#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { buildAssistPages } = require('./scripts/build-assist-pages');
const { renderHidenKoukaPage } = require('./src/lib/hiden-kouka');
const { LMFDB_CARD_MAP_FILE, renderLmfdbCardMap } = require('./scripts/lmfdb-card-map');
const basics = require('./src/lib/monster-basics');
const zukan = require('./src/lib/monster-zukan');
const sale = require('./src/lib/monster-sale');
const sitemapLastmod = require('./src/lib/sitemap-lastmod');
const { hasAuthoredExplanation, contributorNames, renderByline } = require('./src/lib/byline');
const { MAX_MONSTERS: MAX_MENTION_MONSTERS, findCardMentions } = require('./src/lib/card-mentions');
const abilityParser = require('./src/lib/ability-parser');
const { computeAbilityScores, createScorer: createAbilityScorer } = require('./src/lib/ability-score');
const { recommendAbilities } = require('./src/lib/ability-recommend');
const { abilityNotes, abilitySummary, descriptionFact } = require('./src/lib/ability-fit-note');

const REPO = __dirname;
const SITE_URL = 'https://line-monster-farm-tetteikouryaku.com';
const ROOT_PREFIX = '../../../';
const MON_TYPE_ROOT_PREFIX = '../../';
const DRY_RUN = process.argv.includes('--dry');
const GTM_TAG = `<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-PC4NG733');<\/script>`;
const INDEXABLE_THRESHOLD = 800;
// モンスター詳細のインデックス判定（2026-09-27・管理者判断。build-spec 3-1）：
// 解説があって可視1000字以上、または基礎データが登録されている（可視800字以上は共通の下限）。
// 同じ血統・オーラの体は基礎データ以外で差をつけられないため、「相性のいいアシスト能力」の字数だけでは昇格させない
const DETAIL_EXPLANATION_THRESHOLD = 1000;
const PICKUP_SLOTS = 5;
const GACHA_EXCERPT_CHARS = 140;
const GACHA_GATE_VISIBLE_CHARS = 800;
const GACHA_GATE_EXPLANATION = 300;
// 画像が無いモンスター・カードに出す代わりの画像（詳細・一覧・ガチャ枠共通）
const NO_IMAGE = 'img/site/no-image.svg';

// 技（スキル）。列＝技を発動できる間合い、行＝ランク。並びはゲーム内表示に合わせる。
const SKILL_RANGES = ['遠', '中', '近', '零'];
const SKILL_RANKS = [1, 2, 3, 4, 5, 6];
// 技のオーラはモンスターの6色に「無」を足した7値。
const SKILL_AURAS = ['赤', '青', '黄', '黒', '白', '緑', '無'];
// ダメージ・命中率・ガッツダウン・クリティカル率の評価。各段に + 付きが存在する。
// 評価は SS〜G。SS はランク6の技で初出（キュービ種 王狐炎衝）
const SKILL_GRADE_PATTERN = /^(?:SS|[SABCDEFG])\+?$/;
// 技アイコン。撮影した画像を skill-icons/<skillId>.png に置けば表示される。
// あり・なしの正はファイルの有無で、技DBの icon 列は使わない（取り込み直しやCMS化で値が消えないように）。
const SKILL_ICON_DIR = 'skill-icons';
const SKILL_ICON_FILE_PATTERN = /^(sk-\d{4})\.png$/;
// 技登録に必要なレアリティ（★1〜10）
const SKILL_RARITY_MIN = 1;
const SKILL_RARITY_MAX = 10;
// 枠の色分け。ちから＝黄系・かしこさ＝緑系（ゲーム内のアイコン色に合わせる）
const SKILL_TYPE_TONE = { 'ちから': 'power', 'かしこさ': 'wits' };
// 間合いの色。遠＝青・中＝緑・近＝オレンジ・零＝赤（ゲーム内のタブ色）
const SKILL_RANGE_TONE = { '遠': 'far', '中': 'mid', '近': 'near', '零': 'zero' };
// バフ・デバフはゲーム内ヘルプにある共通の状態。技能力テキストの [霊魂] のような表記と結ぶ。
const SKILL_BUFF_KINDS = ['バフ', 'デバフ'];
// 技能力テキストの角括弧には、バフ名のほかに発動条件やゲーム用語も入る。
// バフDBに無いトークンは「未登録候補」として取り込みが報告するので、条件語はここへ足して黙らせる。
const NON_BUFF_TOKENS = [
  '序盤', '中盤', '終盤', '前半', '後半', '有利', '不利', '同色', '異色',
  'シールド', 'バリア', '固有', '自身', '相手',
  // 技能力テキストの効果表記。バフ・デバフ一覧には無い（例 [完全回避Lv2＜1回＞]）
  '完全回避',
  // モン類を指定する発動条件（例 [相手魔族以外]）。バフではない
  '相手魔族以外', '相手幻霊', '自身モン類有利', '自身オーラ有利', '自身有利',
  // 技能力テキスト内の状態表記だが、ゲーム内ヘルプのバフ・デバフ一覧には無い
  'ファイアウェーブ', 'エタニティフレア', 'フレイムタイフーン', '火山', 'プラズマ', '楔', '武天', '武天（連撃与ダメ）', '王者覚醒',
  // モノリス〜ザン種の技能力に出る状態表記・発動条件（入力者確認：いずれもバフ・デバフではない）
  '神秘', '追撃無効', 'ダイスロール', '苺撃（バトル中、全ての技でクリティカル時、ライフステのの追撃を与える）',
  '相手獣族以外', '序盤または終盤', '相手青', '有利以外', '相手出血',
  // オーラ・モン類の相性を指す発動条件（[有利]と同類）。バフではない
  'オーラ有利', 'モン類有利',
  // ガリ種の技能力（祝・神性ほか）が積む状態。ヘルプのバフ・デバフ一覧には無い（入力者確認）。[最大Lv4]は上限の表記
  '神性', '最大',
  // ドラゴン血統の技能力（2026-10-16）。アーマード・ドラゴンはヘルプのバフ・デバフ一覧には無い（入力者確認）
  'アーマード・ドラゴン',
  'アーマード・ドラゴン（すべての技の技ダメージを＜3＞上昇。＜赤＞技を発動するたびに効果を累積し、技ダメージを＜+3＞ずつ加算＜重複不可＞）',
  // メタルナー種の調整（2026-10-14）で出た効果表記。ヘルプのバフ・デバフ一覧には無い（入力者確認）
  '貫通', 'シールド破壊',
  // 2026-10-14 取り込みの12血統で出た角括弧の語。すべてヘルプのバフ・デバフ一覧には無い（入力者確認）
  '相手緑', '相手黄', '相手白', '相手無機以外', '相手創造以外', '相手魔族',
  '狩の印', '狩の印Lv', 'クリ率', '被クリ率', 'アブソリュートゼロ', '攻撃ステータス',
  // 2026-10-16 ドラゴン種（ボルシャック）の技能力で出た状態表記。バフ・デバフではない（入力者確認）
  'アーマード・ドラゴン', 'アーマード・ドラゴン（すべての技の技ダメージを上昇。技を発動するたびに効果を累積し、技ダメージをずつ加算）',
  '多型体Ⅰ（被ダメ低下）', '多型体Ⅲ（丈夫さと回避ステータス）', '多型体Ⅳ（相手の連撃被ダメ）',
  'テンション', '花びら', '黒変転', '凍傷', '渦潮',
  // ステータス名（ケンタウロス種フォトンドライブ「相手より[ちから]が高いとき」）。バフではない
  'ちから', 'かしこさ',
  // ヘンガー種バースト・シーケンスの条件（[オーバーヒート]4以上の時）。ヘルプのバフ・デバフ一覧には無い（入力者確認）
  'オーバーヒート',
  // グリムリーパーの技能力「王冥拳」が続いている間の条件語（[王冥拳]中）。バフ・デバフではない
  '王冥拳',
  // アーク種の技能力「翠き誓い」内の状態表記。ヘルプのバフ・デバフ一覧には無い
  '緑の刻印（技を受けた時、相手の有利オーラ効果、すべての技発動時、すべての技ステータスを上昇）', '業',
  // アーク種メタモルフォーゼのモード名（条件語）と、煌き誓いの刻印。ヘルプのバフ・デバフ一覧には無い
  '天使', '堕天使', '赤の刻印', '赤の擬態（技発動かつ時、有利オーラ効果のを技ステータスに加算）', '赤の刻印（技を受けた時、相手の有利オーラ効果、すべての技発動時、ダメージ上昇）', '青の刻印', '青の擬態（技発動かつ時、有利オーラ効果のを技ステータスに加算）', '白の刻印', '白の擬態（技発動かつ時、モン類有利効果のを技ステータスに加算）', '黄の刻印', '黄の擬態（技発動かつ時、有利オーラ効果のを技ステータスに加算）', '黒の刻印（技を受けた時、相手の有利オーラ効果、すべての技発動時、ガッツダメージ上昇）', '黒の刻印', '黒の擬態（技発動かつ時、モン類有利効果のを技ステータスに加算）', '白の刻印（技を受けた時、相手の有利オーラ効果、すべての被ダメージを減少）', '青の刻印（技を受けた時、相手の有利オーラ効果、すべての技発動時、主ダメージの追撃が発動）', '黄の刻印（技を受けた時、相手の有利オーラ効果、すべての技発動時、クリ率とクリダメを上昇）',
  // ゴースト種RSFの手札状態（[RSF：J（…）] など）。ヘルプのバフ・デバフ一覧には無い
  'RSF：J（すべての技命中時、ダメ追撃）', 'RSF：Q（追撃与ダメ）', 'RSF：K（ガッツダメ）', 'RSF：A（攻撃ステ）',
  // 間合い適性を指す発動条件（例 [遠距離]適性に応じて）。バフではない
  '遠距離', '中距離', '近距離', '零距離',
  // 技能力テキスト内の状態表記だが、ヘルプのバフ一覧には無い（例 [ブロックLv6＜20秒＞]）
  'ブロック',
  // グジラ種「疫：移動不可Lv2」の状態表記。ヘルプのデバフ一覧には無い（2026-09-30 入力者確認）
  '移動不可',
  // 相手のサイズを指す発動条件（例 相手サイズ[大きい]）。バフではない
  '大きい', '小さい', '相手サイズ小', '相手サイズ中または小',
  // ジョーカー種の技強化（2026-12-24）で出た状態表記。ヘルプのバフ・デバフ一覧には無い（入力者確認）
  '恐怖', '不安',
  // 同じ強化の「メランコリー」の発動条件。バフではない
  '間合い適性SS以上',
];

// モン類の表示順（公式順）。表示に関わる並びはすべてこれを使うこと。
const MON_ORDER = ['souzou', 'genrei', 'mazoku', 'kemono', 'kaibutsu', 'muki'];

// モン類アイコン（img/mon-type/<monSlug>.png）とオーラアイコン（img/aura/<色>.png）。
// ゲームの絞り込み画面から切り抜いた透過PNG（表示の2倍の大きさ）。作り方は build-spec 5-13
const MON_TYPE_ICON_DIR = 'img/mon-type';
const AURA_ICON_DIR = 'img/aura';
const AURA_ICON_SLUG = { 赤: 'red', 青: 'blue', 黄: 'yellow', 緑: 'green', 白: 'white', 黒: 'black' };

// alt を空にするのは、すぐ隣にモン類名・オーラ名の文字があるとき（読み上げが二重になるため）
function renderMonTypeIcon(monSlug, rootPrefix, size, alt = '', className = 'mon-type-icon') {
  return `<img class="${className}" src="${rootPrefix}${MON_TYPE_ICON_DIR}/${escapeHtml(monSlug)}.png" alt="${escapeHtml(alt)}" width="${size}" height="${size}">`;
}

function renderAuraIcon(aura, rootPrefix, size, alt = aura) {
  const slug = AURA_ICON_SLUG[aura];
  if (!slug) return escapeHtml(aura);
  return `<img class="aura-icon" src="${rootPrefix}${AURA_ICON_DIR}/${slug}.png" alt="${escapeHtml(alt)}" width="${size}" height="${size}">`;
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(REPO, relativePath), 'utf8'));
}

function readScriptValue(relativePath, variableName) {
  const source = fs.readFileSync(path.join(REPO, relativePath), 'utf8');
  return Function(`${source}\n;return ${variableName};`)();
}

function countTaxonomyEntries(taxonomy) {
  if (!taxonomy) return { bloods: 0, monTypes: 0 };
  const bloods = taxonomy.bloods || taxonomy.blood || {};
  const monTypes = taxonomy.monTypes || taxonomy.mons || taxonomy.mon || {};
  return {
    bloods: Array.isArray(bloods) ? bloods.length : Object.keys(bloods).length,
    monTypes: Array.isArray(monTypes) ? monTypes.length : Object.keys(monTypes).length,
  };
}

// skill-icons/ にある技アイコンを skillId → 寸法 で返す。寸法はPNGのヘッダから読み、
// width/height 属性に書いて読み込み中のレイアウトのずれを防ぐ。
function loadSkillIcons(repo) {
  const icons = new Map();
  const dir = path.join(repo, SKILL_ICON_DIR);
  if (!fs.existsSync(dir)) return icons;
  for (const file of fs.readdirSync(dir).sort()) {
    const match = file.match(SKILL_ICON_FILE_PATTERN);
    if (!match) continue;
    const header = fs.readFileSync(path.join(dir, file)).subarray(0, 24);
    if (header.length < 24 || header.toString('latin1', 12, 16) !== 'IHDR') {
      throw new Error(`${SKILL_ICON_DIR}/${file}: PNGとして読めません`);
    }
    icons.set(match[1], { width: header.readUInt32BE(16), height: header.readUInt32BE(20) });
  }
  return icons;
}

function loadInputs() {
  const required = [
    'src/data/monster-ids.json',
    'src/data/monsters-editorial.json',
    'src/data/monster-images.json',
    'monsters-data.js',
    'cards/cards-data.js',
    'src/data/assist-cards.json',
    'src/data/gachas.json',
    'src/data/gacha-types.json',
    'monsters.html',
    'sitemap.xml',
  ];
  const missing = required.filter(file => !fs.existsSync(path.join(REPO, file)));
  if (missing.length) {
    throw new Error(`入力ファイルが見つかりません: ${missing.join(', ')}`);
  }

  const idsJson = readJson('src/data/monster-ids.json');
  const editorialJson = readJson('src/data/monsters-editorial.json');
  const imagesJson = readJson('src/data/monster-images.json');
  const monstersData = readScriptValue('monsters-data.js', 'monstersData');
  const cardsData = readScriptValue('cards/cards-data.js', 'cardsData');
  const assistCardsJson = readJson('src/data/assist-cards.json');
  const gachasJson = readJson('src/data/gachas.json');
  const gachaTypesJson = readJson('src/data/gacha-types.json');
  const taxonomyPath = path.join(REPO, 'src/data/taxonomy.json');
  const taxonomy = fs.existsSync(taxonomyPath) ? readJson('src/data/taxonomy.json') : null;
  // 技DBは任意入力。無い・空でも血統ページを1枚も生成せずビルドを通す。
  const skillsPath = path.join(REPO, 'src/data/monster-skills.json');
  const skillsJson = fs.existsSync(skillsPath) ? readJson('src/data/monster-skills.json') : null;
  const skillAbilitiesPath = path.join(REPO, 'src/data/skill-abilities.json');
  const skillAbilitiesJson = fs.existsSync(skillAbilitiesPath) ? readJson('src/data/skill-abilities.json') : null;
  const skillBuffsPath = path.join(REPO, 'src/data/skill-buffs.json');
  const skillBuffsJson = fs.existsSync(skillBuffsPath) ? readJson('src/data/skill-buffs.json') : null;
  const skillIcons = loadSkillIcons(REPO);
  // 基礎データ（素質・特徴・適性）は任意入力。無ければセクションを出さずにビルドを通す。
  const basicsPath = path.join(REPO, 'src/data/monster-basics.json');
  const basicsJson = fs.existsSync(basicsPath) ? readJson('src/data/monster-basics.json') : null;
  // モンスター図鑑（図鑑の文章・運営者の育成記録）も任意入力。無ければ節を出さない（P-008-2・5-14）
  const zukanPath = path.join(REPO, 'src/data/monster-zukan.json');
  const zukanJson = fs.existsSync(zukanPath) ? readJson('src/data/monster-zukan.json') : null;
  // 売却時（プシュケー／プシュケーの粉末）。基礎データのある体の「特徴」に出す任意入力（5-11）
  const salePath = path.join(REPO, 'src/data/monster-sale.json');
  const saleJson = fs.existsSync(salePath) ? readJson('src/data/monster-sale.json') : null;

  const monsters = idsJson.monsters;
  const editorial = Object.values(editorialJson.monsters);
  const images = imagesJson.images;
  const ids = monsters.map(monster => monster.id);
  const idSet = new Set(ids);
  const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
  const invalidIds = ids.filter(id => !/^\d{4}$/.test(id));
  const unknownEditorialIds = editorial.filter(entry => !idSet.has(entry.id)).map(entry => entry.id);
  const unknownImageIds = Object.keys(images).filter(id => !idSet.has(id));

  const errors = [];
  if (unknownEditorialIds.length) {
    errors.push(`monsters-editorial.json に未知のID: ${unknownEditorialIds.join(', ')}`);
  }
  if (unknownImageIds.length) {
    errors.push(`monster-images.json に未知のID: ${unknownImageIds.join(', ')}`);
  }
  if (duplicateIds.length) {
    errors.push(`monster-ids.json に重複ID: ${[...new Set(duplicateIds)].join(', ')}`);
  }
  if (invalidIds.length) {
    errors.push(`monster-ids.json に4桁でないID: ${invalidIds.join(', ')}`);
  }
  if (monstersData.length !== monsters.length) {
    errors.push(`monsters-data.js と monster-ids.json の件数不一致: ${monstersData.length} / ${monsters.length}`);
  }
  if (basicsJson) errors.push(...basics.validateMonsterBasics(basicsJson, idsJson));
  errors.push(...validateHiddenFlags(editorial, 'monsters-editorial.json', 'id'));
  errors.push(...validateHiddenFlags(assistCardsJson.cards, 'assist-cards.json', 'cardId'));
  if (errors.length) throw new Error(errors.join('\n'));

  const runtimeById = new Map(
    monsters.map(monster => [monster.id, monstersData[monster.arrayIndex]])
  );
  // 準備中（CMSの「準備中」チェック）の体はIDとmonsters-data.jsの行を持つが、詳細ページ・一覧・
  // sitemap・技表のリンクには出さない。ガチャのピックアップ枠にだけリンク無しで出す（gacha-design 12章）。
  const hiddenIds = new Set(editorial.filter(entry => entry.hidden === true).map(entry => entry.id));
  const publicMonsters = monsters.filter(monster => !hiddenIds.has(monster.id));
  const hiddenMonsterById = new Map(monsters
    .filter(monster => hiddenIds.has(monster.id))
    .map(monster => [monster.id, { ...monster, hidden: true }]));
  const monsterById = new Map(publicMonsters.map(monster => [monster.id, monster]));

  return {
    idsJson,
    monsters: publicMonsters,
    allMonsters: monsters.map(monster => hiddenMonsterById.get(monster.id) || monster),
    hiddenMonsterById,
    editorial: editorial.filter(entry => !hiddenIds.has(entry.id)),
    allEditorial: editorial,
    images,
    cardsData,
    assistCards: assistCardsJson.cards,
    publicAssistCards: assistCardsJson.cards.filter(card => card.hidden !== true),
    gachasJson,
    gachaTypesJson,
    taxonomy,
    skillsJson,
    skillAbilitiesJson,
    skillBuffsJson,
    skillIcons,
    basicsJson,
    zukanJson,
    saleJson,
    sitemap: fs.readFileSync(path.join(REPO, 'sitemap.xml'), 'utf8'),
    runtimeById,
    monsterById,
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// オーラ → モン類 → 限定 の順で共通バッジ行を組み立てる。
// 限定でないモンスターには限定バッジを出さない（空要素も出さない）。
function renderBadgeRow({ aura, mon = '', limitedLabel = '', small = false, compact = false, indent = '' }) {
  // compact は縦型カード用。1行に収めるためオーラは色1文字、限定は画像側のオーバーレイへ回す。
  const auraText = compact ? `${escapeHtml(aura)}` : `${escapeHtml(aura)}オーラ`;
  const badges = [
    `<span class="aura-badge-lg aura-${escapeHtml(aura)}"><span class="aura-dot"></span>${auraText}</span>`,
  ];
  if (mon) badges.push(`<span class="mon-badge">${escapeHtml(mon)}</span>`);
  if (!compact && limitedLabel) badges.push(`<span class="limited-badge-inline">${escapeHtml(limitedLabel)}</span>`);
  let rowClass = 'badge-row';
  if (compact) rowClass = 'badge-row badge-row--compact';
  else if (small) rowClass = 'badge-row badge-row--sm';
  const inner = badges.map(badge => `${indent}  ${badge}`).join('\n');
  return `<div class="${rowClass}">\n${inner}\n${indent}</div>`;
}

// 縦型モンスターカード。モン類一覧の解説なし枠・詳細の「同じ血統のモンスター」で共有する。
function renderMonCard({ href, image, name, aura, mon, subBlood, limitedLabel, indent = '        ', extraClass = '', attrs = '', meta = `副血統：${subBlood}` }) {
  const inner = `${indent}  `;
  const imgBlock = image
    ? `\n${inner}<div class="mon-card-img-wrap">\n${inner}  <img class="mon-card-img" src="${escapeHtml(image)}" alt="${escapeHtml(name)}" loading="lazy">${limitedLabel ? `\n${inner}  <span class="mon-card-limited">${escapeHtml(limitedLabel)}</span>` : ''}\n${inner}</div>`
    : '';
  return `${indent}<a class="mon-card${extraClass ? ` ${extraClass}` : ''}" href="${escapeHtml(href)}"${attrs}>${imgBlock}
${inner}<div class="mon-card-info">
${inner}  <div class="mon-card-name">${escapeHtml(name)}</div>
${inner}  ${renderBadgeRow({ aura, mon, compact: true, indent: `${inner}  ` })}
${inner}  <div class="mon-card-meta">${escapeHtml(meta)}</div>
${inner}</div>
${indent}</a>`;
}

// 限定ラベル。限定なのにラベルが空なら「限定」を使う。
function limitedLabelOf(source) {
  if (!source || !source.limited) return '';
  return source.limitedLabel || '限定';
}

function formatExplanation(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  let gap = false;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      gap = true;
      index++;
      continue;
    }

    const gapClass = gap && blocks.length ? ' class="gap"' : '';
    if (/^[・･]/.test(line)) {
      const bulletLines = [];
      while (index < lines.length && /^[・･]/.test(lines[index])) {
        bulletLines.push(lines[index].slice(1));
        index++;
      }
      if (bulletLines.length >= 2) {
        blocks.push(`<ul${gapClass}>${bulletLines.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
      } else {
        blocks.push(`<p${gapClass}>${escapeHtml(line)}</p>`);
      }
      gap = false;
      continue;
    }

    blocks.push(`<p${gapClass}>${escapeHtml(line)}</p>`);
    gap = false;
    index++;
  }

  return blocks.join('');
}

function descriptionFrom(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= 140) return normalized;
  const candidate = normalized.slice(0, 140);
  const sentenceEnd = candidate.lastIndexOf('。');
  if (sentenceEnd >= 40) return candidate.slice(0, sentenceEnd + 1);
  return candidate.slice(0, 100) + '…';
}

function visibleChars(html) {
  const withoutInvisible = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const body = withoutInvisible.match(/<body[\s\S]*?<\/body>/i);
  return (body ? body[0] : withoutInvisible)
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, '')
    .length;
}

function gachaExcerpt(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= GACHA_EXCERPT_CHARS) return normalized;
  return `${normalized.slice(0, GACHA_EXCERPT_CHARS)}…`;
}

function replaceMarkerBlock(source, markerName, innerHtml, commentStyle = 'html', fileName = '<source>') {
  const prefix = commentStyle === 'js' ? '// ' : '<!-- ';
  const suffix = commentStyle === 'js' ? '' : ' -->';
  const startMarker = `${prefix}GACHA:${markerName}:START${suffix}`;
  const endMarker = `${prefix}GACHA:${markerName}:END${suffix}`;
  const starts = [];
  const ends = [];
  for (let offset = source.indexOf(startMarker); offset !== -1; offset = source.indexOf(startMarker, offset + startMarker.length)) starts.push(offset);
  for (let offset = source.indexOf(endMarker); offset !== -1; offset = source.indexOf(endMarker, offset + endMarker.length)) ends.push(offset);
  if (starts.length !== 1 || ends.length !== 1) {
    throw new Error(`${fileName}: GACHA:${markerName} マーカーはSTART・END各1個が必要です（START ${starts.length} / END ${ends.length}）`);
  }
  if (starts[0] > ends[0]) throw new Error(`${fileName}: GACHA:${markerName} のSTARTがENDより後です`);
  if (innerHtml === null) return source;
  const contentStart = starts[0] + startMarker.length;
  return source.slice(0, contentStart) + `\n${innerHtml}${innerHtml ? '\n' : ''}` + source.slice(ends[0]);
}

function escapeJsSingleQuoted(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    .replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function publishedGachas(gachaDb) {
  return gachaDb.gachas.filter(gacha => gacha.status === 'published');
}

function currentGachas(gachas, now) {
  const timestamp = Date.parse(now);
  return gachas.filter(gacha => Date.parse(gacha.startAt) <= timestamp && timestamp <= Date.parse(gacha.endAt))
    .sort((a, b) => b.startAt.localeCompare(a.startAt) || a.gachaId.localeCompare(b.gachaId));
}

function selectRerollGacha(gachas, now) {
  const candidates = currentGachas(gachas, now);
  if (!candidates.length) return null;
  const priority = candidates.filter(gacha => gacha.rerollPriority === true);
  return (priority.length ? priority : candidates)[0];
}

// トップのピックアップ枠。セクションの器ごとマーカー内へ出力し、
// 対象0件のときは何も出力しない（セクションごと消える）。
function renderTopPickupSection(title, body) {
  return `  <div class="section">\n    <div class="section-title">${title}</div>\n${body}\n  </div>`;
}

// 開催予定ガチャ。ガチャ一覧と同じカードを使い、予定が0件ならセクションごと消える。
function renderTopUpcomingGachas(gachas, now) {
  const upcoming = gachas.filter(gacha => Date.parse(now) < Date.parse(gacha.startAt))
    .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.gachaId.localeCompare(b.gachaId));
  if (!upcoming.length) return '';
  const cards = upcoming.map(gacha => renderGachaCard(gacha, {
    href: `gacha/${gacha.gachaId}.html`,
    imageSrc: gacha.image,
    typeSuffix: ` / ${gachaStartLabel(gacha.startAt)}`,
  })).join('\n');
  return renderTopPickupSection('開催予定のガチャ', `    <div class="gacha-grid">\n${cards}\n    </div>`);
}

const TOP_PICKUP_EMPTY = '    <p>現在開催中のガチャはありません。<a href="gacha/">開催中ガチャ一覧を見る</a></p>';

function renderTopMonsterPickups(gachas, context) {
  const title = '現在のピックアップモンスター一覧';
  if (!gachas.length) return renderTopPickupSection(title, TOP_PICKUP_EMPTY);
  const blocks = gachas.filter(gacha => gacha.pickupMonsters.length).map(gacha => `    <h3 class="pickup-gacha-title">${escapeHtml(gacha.name)}</h3>\n    <div class="card-grid wide-grid">\n${gacha.pickupMonsters.map(pickup => {
    const monster = context.monstersById.get(pickup.id);
    const image = gachaMonsterImage(monster, context.root);
    const excerpt = gachaMonsterExcerpt(monster, context);
    const [open, close] = pickupWrapper(monster.hidden ? '' : String(monster.url).replace(/^\//, ''));
    return `      ${open}\n        <img class="card-img" src="${escapeHtml(image)}" alt="${escapeHtml(monster.name)}">\n        <div class="card-info">\n          <div class="card-name">${escapeHtml(monster.name)}</div>\n          ${renderBadgeRow({ aura: monster.aura, mon: monster.mon, limitedLabel: limitedLabelOf(monster), small: true, indent: '          ' })}${excerpt ? `\n          <div class="wide-card-excerpt">${escapeHtml(excerpt)}</div>` : ''}\n        </div>\n      ${close}`;
  }).join('\n')}\n    </div>`);
  if (!blocks.length) return '';
  return renderTopPickupSection(title, blocks.join('\n'));
}

function renderTopCardPickups(gachas, context) {
  const title = '現在のピックアップアシストカード一覧';
  if (!gachas.length) return renderTopPickupSection(title, TOP_PICKUP_EMPTY);
  const blocks = gachas.filter(gacha => gacha.pickupCards.length).map(gacha => `    <h3 class="pickup-gacha-title">${escapeHtml(gacha.name)}</h3>\n    <div class="card-grid wide-grid">\n${gacha.pickupCards.map(pickup => renderPickupCardSummary(context.cardsById.get(pickup.cardId), '')).join('\n')}\n    </div>`);
  if (!blocks.length) return '';
  return renderTopPickupSection(title, blocks.join('\n'));
}

// ピックアップ枠の外側。準備中（hidden）は詳細ページが無いのでリンクにしない
function pickupWrapper(href) {
  return href
    ? [`<a class="card wide-card" href="${escapeHtml(href)}">`, '</a>']
    : ['<article class="card wide-card">', '</article>'];
}

// 準備中の体・カードは性能が未確定なので、解説があっても抜粋を出さない
function gachaMonsterExcerpt(monster, context) {
  if (monster.hidden) return '';
  const editorial = context.editorialById.get(monster.id);
  return gachaExcerpt(editorial && editorial.explanation);
}

function gachaCardExcerpt(card) {
  return card.hidden ? '' : gachaExcerpt(card.explanation);
}

// トップとリセマラのカード枠。rootPrefix はページからサイト直下への相対パス
function renderPickupCardSummary(card, rootPrefix) {
  const excerpt = gachaCardExcerpt(card);
  const [open, close] = pickupWrapper(card.hidden ? '' : `${rootPrefix}cards/${card.cardId}.html`);
  return `      ${open}\n        <img class="card-img" src="${escapeHtml(rootPrefix + (card.image || NO_IMAGE))}" alt="${escapeHtml(card.name)}">\n        <div class="card-info">\n          <div class="card-name">${escapeHtml(card.name)}</div>\n          <span class="rarity rarity-${escapeHtml(card.rarity)}">${escapeHtml(card.rarity)}</span>${excerpt ? `\n          <div class="wide-card-excerpt">${escapeHtml(excerpt)}</div>` : ''}\n        </div>\n      ${close}`;
}

// ガチャ詳細の枠の下段。排出率は任意で、空（null）のときは行ごと出さない
function renderPickupExtras(pickup, excerpt) {
  return [
    pickup.rate == null ? '' : `<p class="gacha-pickup-rate">排出率 ${escapeHtml(pickup.rate)}%</p>`,
    excerpt ? `<p class="wide-card-excerpt" data-gacha-excerpt>${escapeHtml(excerpt)}</p>` : '',
  ].filter(Boolean).map(line => `\n          ${line}`).join('');
}

function renderGachaUpdates(gachas, context) {
  // 同じ公開日はgachaId降順（後から追加した新しいものが上）
  return [...gachas].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.gachaId.localeCompare(a.gachaId)).map(gacha => {
    const names = gacha.pickupMonsters.map(item => context.monstersById.get(item.id).name)
      .concat(gacha.pickupCards.map(item => context.cardsById.get(item.cardId).name));
    const text = `ガチャ更新：${gacha.name}のピックアップ${names.length ? `（${names.join('・')}）` : ''}情報を掲載`;
    return `['${escapeJsSingleQuoted(gacha.publishedAt.replace(/-/g, '.'))}', a('gacha/${escapeJsSingleQuoted(gacha.gachaId)}.html','${escapeJsSingleQuoted(text)}')],`;
  }).join('\n');
}

function renderReroll(gacha, context) {
  // 見た目はガチャ一覧のガチャ枠＋トップのピックアップ一覧に合わせる（順位は付けない）
  const banner = `    <div class="gacha-grid">\n${renderGachaCard(gacha, {
    href: `gacha/${gacha.gachaId}.html`,
    imageSrc: gacha.image,
  })}\n    </div>`;
  const cards = gacha.pickupCards
    .map(pickup => renderPickupCardSummary(context.cardsById.get(pickup.cardId), ''))
    .join('\n');
  const grid = cards ? `\n\n    <div class="card-grid wide-grid reroll-pickup-grid">\n${cards}\n    </div>` : '';
  return `${banner}${grid}\n\n    <div class="expl-body">${formatExplanation(gacha.explanation)}</div>`;
}

// ガチャ一覧と同じカード（バナー・タイトル・種別・期間）。一覧・モンスター・カード各ページで共用する
function renderGachaCard(gacha, { href, imageSrc, typeSuffix = '' }) {
  return `      <a class="card" href="${escapeHtml(href)}"><img class="gacha-banner" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(gacha.name)}"><div class="card-info gacha-card-info"><h3 class="card-name gacha-name">${escapeHtml(gacha.name)}</h3><p class="gacha-type">${escapeHtml(gacha.gachaType)}${escapeHtml(typeSuffix)}</p><p class="gacha-period">期間：${escapeHtml(formatGachaPeriod(gacha.startAt))} ～ ${escapeHtml(formatGachaPeriod(gacha.endAt))}</p></div></a>`;
}

// variant: 'box' はモンスター詳細の .section-box、'section' はその他ページの .section
function renderGachaAppearances(gachas, kind, id, rootPrefix, variant = 'section') {
  const matched = gachas.filter(gacha => (kind === 'monster' ? gacha.pickupMonsters : gacha.pickupCards)
    .some(pickup => (kind === 'monster' ? pickup.id : pickup.cardId) === id))
    .sort((a, b) => b.startAt.localeCompare(a.startAt) || a.gachaId.localeCompare(b.gachaId));
  if (!matched.length) return '';
  const cards = matched.map(gacha => renderGachaCard(gacha, {
    href: `${rootPrefix}gacha/${gacha.gachaId}.html`,
    imageSrc: `${rootPrefix}${gacha.image}`,
  })).join('\n');
  const grid = `    <div class="gacha-grid">\n${cards}\n    </div>`;
  if (variant === 'box') {
    return `\n  <div class="section-box">\n    <div class="section-header">\n      <h2 class="section-title">登場ガチャ</h2>\n    </div>\n${grid}\n  </div>\n`;
  }
  return `\n  <section class="section">\n    <h2 class="section-title">登場ガチャ</h2>\n${grid}\n  </section>\n`;
}

function validJstTimestamp(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})\+09:00$/);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const numbers = match.slice(1).map(Number);
  const local = new Date(Date.UTC(numbers[0], numbers[1] - 1, numbers[2], numbers[3], numbers[4]));
  return local.getUTCFullYear() === numbers[0]
    && local.getUTCMonth() + 1 === numbers[1]
    && local.getUTCDate() === numbers[2]
    && local.getUTCHours() === numbers[3]
    && local.getUTCMinutes() === numbers[4];
}

// 排出率は任意。未入力は null、入力時は0超100以下の数値
function validPickupRate(rate) {
  return rate === null || (typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate <= 100);
}

function validateGachaData({ root = REPO, gachaDb, typeDb, monsterDb, cardDb }) {
  const issues = [];
  if (!gachaDb || gachaDb.schemaVersion == null || !Array.isArray(gachaDb.gachas)) {
    issues.push('gachas.jsonのschemaVersionまたはgachas配列が不正');
  }
  if (!typeDb || typeDb.schemaVersion == null || !Array.isArray(typeDb.types)) {
    issues.push('gacha-types.jsonのschemaVersionまたはtypes配列が不正');
  }
  if (issues.length) return issues;

  const monsters = Array.isArray(monsterDb) ? monsterDb : [];
  const cards = Array.isArray(cardDb) ? cardDb : [];
  const monsterIds = new Set(monsters.map(monster => monster.id));
  const cardIds = new Set(cards.map(card => card.cardId));
  const types = new Set(typeDb.types);
  const ids = gachaDb.gachas.map(gacha => gacha && gacha.gachaId);
  const duplicateIds = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));

  for (const gacha of gachaDb.gachas) {
    const label = gacha && gacha.gachaId ? gacha.gachaId : '<gachaIdなし>';
    if (!gacha || !/^\d{8}-\d+$/.test(String(gacha.gachaId || ''))) {
      issues.push(`${label}: gachaId形式が不正`);
      continue;
    }
    if (duplicateIds.has(gacha.gachaId)) issues.push(`${label}: gachaIdが重複`);
    if (!validJstTimestamp(gacha.startAt)) issues.push(`${label}: startAtがJST日時でない`);
    if (!validJstTimestamp(gacha.endAt)) issues.push(`${label}: endAtがJST日時でない`);
    if (Number.isFinite(Date.parse(gacha.startAt)) && Number.isFinite(Date.parse(gacha.endAt))
        && Date.parse(gacha.startAt) >= Date.parse(gacha.endAt)) {
      issues.push(`${label}: startAtがendAtより前でない`);
    }
    if (!types.has(gacha.gachaType)) issues.push(`${label}: gachaTypeがマスタにない`);
    const pickupMonsters = Array.isArray(gacha.pickupMonsters) ? gacha.pickupMonsters : [];
    const pickupCards = Array.isArray(gacha.pickupCards) ? gacha.pickupCards : [];
    if (!Array.isArray(gacha.pickupMonsters)) issues.push(`${label}: pickupMonstersが配列でない`);
    if (!Array.isArray(gacha.pickupCards)) issues.push(`${label}: pickupCardsが配列でない`);
    if (pickupMonsters.length > PICKUP_SLOTS) issues.push(`${label}: pickupMonstersが${PICKUP_SLOTS}枠を超過`);
    if (pickupCards.length > PICKUP_SLOTS) issues.push(`${label}: pickupCardsが${PICKUP_SLOTS}枠を超過`);
    for (const pickup of pickupMonsters) {
      if (!pickup || !monsterIds.has(pickup.id)) issues.push(`${label}: 未知のモンスターID ${pickup && pickup.id}`);
      if (!pickup || !validPickupRate(pickup.rate)) {
        issues.push(`${label}: モンスター排出率がnull（未入力）でも0超100以下の数値でもない`);
      }
    }
    for (const pickup of pickupCards) {
      if (!pickup || !cardIds.has(pickup.cardId)) issues.push(`${label}: 未知のcardId ${pickup && pickup.cardId}`);
      if (!pickup || !validPickupRate(pickup.rate)) {
        issues.push(`${label}: カード排出率がnull（未入力）でも0超100以下の数値でもない`);
      }
    }
    if (typeof gacha.image !== 'string'
        || !/^gacha-banner\/[A-Za-z0-9._-]+\.(jpg|png|webp)$/i.test(gacha.image)
        || !fs.existsSync(path.join(root, gacha.image))) {
      issues.push(`${label}: imageがgacha-banner/に実在しない`);
    }
    if (gacha.status === 'published' && !String(gacha.publishedAt || '').trim()) {
      issues.push(`${label}: publishedなのにpublishedAtが空`);
    }
  }
  return issues;
}

function formatGachaPeriod(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})\+09:00$/);
  if (!match) return String(value || '');
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日 ${match[4]}:${match[5]}`;
}

function gachaStartLabel(value) {
  const match = String(value || '').match(/^\d{4}-(\d{2})-(\d{2})T/);
  return match ? `${Number(match[1])}月${Number(match[2])}日開始` : '開始前';
}

// 画像ファイルが実在しない体（画像未登録の準備中など）はNO IMAGEにする
function gachaMonsterImage(monster, root) {
  const image = monster.localImg
    ? `monster/${monster.localImg}`
    : String(monster.image || '').replace(/^img\/monster\//, 'monster/');
  return image && fs.existsSync(path.join(root, image)) ? image : NO_IMAGE;
}

function renderGachaPickupMonster(pickup, monster, context) {
  const excerpt = gachaMonsterExcerpt(monster, context);
  const detailPath = String(monster.url || '').replace(/^\//, '');
  const hasDetail = !monster.hidden && detailPath && fs.existsSync(path.join(context.root, detailPath));
  const image = gachaMonsterImage(monster, context.root);
  const [openingTag, closingTag] = pickupWrapper(hasDetail ? `../${detailPath}` : '');
  return `      ${openingTag}
        <img class="card-img" src="../${escapeHtml(image)}" alt="${escapeHtml(monster.name)}">
        <div class="card-info">
          <h3 class="card-name gacha-pickup-name">${escapeHtml(monster.name)}</h3>
          ${renderBadgeRow({ aura: monster.aura, mon: monster.mon, limitedLabel: limitedLabelOf(monster), small: true, indent: '          ' })}
          <p class="gacha-pickup-blood">${escapeHtml(monster.blood)}（副血統：${escapeHtml(monster.subBlood)}）</p>${renderPickupExtras(pickup, excerpt)}
        </div>
      ${closingTag}`;
}

function renderGachaPickupCard(pickup, card) {
  const excerpt = gachaCardExcerpt(card);
  const [openingTag, closingTag] = pickupWrapper(card.hidden ? '' : `../cards/${card.cardId}.html`);
  return `      ${openingTag}
        <img class="card-img" src="../${escapeHtml(card.image || NO_IMAGE)}" alt="${escapeHtml(card.name)}">
        <div class="card-info">
          <h3 class="card-name gacha-pickup-name">${escapeHtml(card.name)}</h3>
          ${renderBadgeRow({ aura: card.aura, mon: card.monType, small: true, indent: '          ' })}
          <p class="gacha-pickup-blood">${escapeHtml(card.rarity)} / ${escapeHtml(card.cardType)}</p>${renderPickupExtras(pickup, excerpt)}
        </div>
      ${closingTag}`;
}

function renderGachaBody(gacha, context, includeExcerpts = true) {
  const monsterCards = gacha.pickupMonsters.map(pickup => {
    const monster = context.monstersById.get(pickup.id);
    const html = renderGachaPickupMonster(pickup, monster, context);
    return includeExcerpts ? html : html.replace(/\s*<p data-gacha-excerpt>[\s\S]*?<\/p>/, '');
  }).join('\n');
  const assistCards = gacha.pickupCards.map(pickup => {
    const card = context.cardsById.get(pickup.cardId);
    const html = renderGachaPickupCard(pickup, card);
    return includeExcerpts ? html : html.replace(/\s*<p data-gacha-excerpt>[\s\S]*?<\/p>/, '');
  }).join('\n');
  const explanation = String(gacha.explanation || '').trim()
    ? `\n  <section class="section"><h2 class="section-title">ガチャ解説</h2><div class="expl-body">${formatExplanation(gacha.explanation)}</div></section>`
    : '';
  return `<body>
<header><div class="header-inner"><a href="../index.html" class="logo"><img src="../img/site/logo.png" alt="LINEモンスターファーム徹底攻略" width="260" height="125"></a><nav><a href="../monsters.html">モンスター<span class="nav-sub">一覧</span></a><a href="../assist.html">アシストカード<span class="nav-sub">一覧</span></a><a href="index.html" class="active">開催中ガチャ<span class="nav-sub">一覧</span></a></nav></div></header>
<main class="container">
  <p class="page-breadcrumb"><a href="../index.html">トップ</a> &gt; <a href="index.html">開催中ガチャ一覧</a> &gt; ${escapeHtml(gacha.name)}</p>
  <h1 class="page-title">${escapeHtml(gacha.name)}</h1>
  <section class="section gacha-head">
    <img class="gacha-hero" src="../${escapeHtml(gacha.image)}" alt="${escapeHtml(gacha.name)}">
    <dl class="gacha-meta">
      <div><dt>種別</dt><dd>${escapeHtml(gacha.gachaType)}</dd></div>
      <div><dt>開催期間</dt><dd>${escapeHtml(formatGachaPeriod(gacha.startAt))} ～ ${escapeHtml(formatGachaPeriod(gacha.endAt))}</dd></div>
    </dl>
  </section>${explanation}${monsterCards ? `
  <section class="section"><h2 class="section-title">ピックアップモンスター</h2><div class="card-grid wide-grid">
${monsterCards}
  </div></section>` : ''}${assistCards ? `
  <section class="section"><h2 class="section-title">ピックアップアシストカード</h2><div class="card-grid wide-grid">
${assistCards}
  </div></section>` : ''}
  <section class="section"><h2 class="section-title">関連リンク</h2><div class="menu-grid"><a class="menu-link" href="index.html">開催中ガチャ一覧へ戻る</a></div></section>
</main>
<footer>&copy; 2026 LINEモンスターファーム徹底攻略 ／ 非公式ファンサイト ／ <a href="../profile.html" style="color:#aaa;text-decoration:none;">管理人プロフィール</a> ／ <a href="../contact.html" style="color:#aaa;text-decoration:none;">お問い合わせ</a> ／ <a href="../privacy.html" style="color:#aaa;text-decoration:none;">プライバシーポリシー</a></footer>
</body>`;
}

function renderGachaDetail(gacha, context) {
  const body = renderGachaBody(gacha, context, true);
  const bodyWithoutExcerpts = renderGachaBody(gacha, context, false);
  const contentCharacters = visibleChars(body);
  const templateCharacters = visibleChars(bodyWithoutExcerpts);
  const explanationCharacters = String(gacha.explanation || '').trim().length;
  const indexable = contentCharacters >= GACHA_GATE_VISIBLE_CHARS
    && explanationCharacters >= GACHA_GATE_EXPLANATION;
  const descriptionSource = String(gacha.explanation || '').trim()
    || `${gacha.name}のピックアップモンスターとアシストカード、排出率、開催期間を掲載しています。`;
  const description = descriptionFrom(descriptionSource);
  const robotsMeta = indexable ? '' : '\n  <meta name="robots" content="noindex,follow">';
  const adsense = indexable
    ? '\n  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7841397391542171" crossorigin="anonymous"></script>'
    : '';
  const canonical = `${SITE_URL}/gacha/${gacha.gachaId}.html`;
  const html = `<!-- このファイルは build.js が自動生成しています。直接編集しないでください。 -->
<!-- 元データ: src/data/gachas.json -->
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  ${GTM_TAG}
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(gacha.name)} | LINEモンスターファーム徹底攻略</title>
  <meta name="description" content="${escapeHtml(description)}">${robotsMeta}
  <link rel="canonical" href="${canonical}">
  <link rel="stylesheet" href="../style.css">${adsense}
</head>
${body}
</html>
`;
  return {
    html,
    indexable,
    contentCharacters,
    templateCharacters,
    excerptCharacters: contentCharacters - templateCharacters,
    canonical,
    description,
  };
}

function renderGachaIndex(gachas, now) {
  // 開催予定を一番上に置く（予告は開始3日前ごろで、その時点の開催中ガチャはほぼ引き終わっているため）
  const upcoming = [];
  const current = [];
  const ended = [];
  const nowTime = Date.parse(now);
  for (const gacha of [...gachas].sort((a, b) => b.startAt.localeCompare(a.startAt) || a.gachaId.localeCompare(b.gachaId))) {
    if (nowTime < Date.parse(gacha.startAt)) upcoming.push(gacha);
    else if (nowTime <= Date.parse(gacha.endAt)) current.push(gacha);
    else ended.push(gacha);
  }
  // 開催予定は開始が近い順
  upcoming.reverse();
  const rows = list => list.map(gacha => renderGachaCard(gacha, {
    href: `${gacha.gachaId}.html`,
    imageSrc: `../${gacha.image}`,
    typeSuffix: Date.parse(now) < Date.parse(gacha.startAt) ? ` / ${gachaStartLabel(gacha.startAt)}` : '',
  })).join('\n');
  const section = (title, list) => list.length
    ? `\n  <section class="section"><h2 class="section-title">${title}</h2><div class="gacha-grid">\n${rows(list)}\n  </div></section>`
    : '';
  return `<!-- このファイルは build.js が自動生成しています。直接編集しないでください。 -->
<!-- 元データ: src/data/gachas.json -->
<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8">${GTM_TAG}<meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>開催中ガチャ一覧 | LINEモンスターファーム徹底攻略</title>
  <meta name="description" content="開催予定・開催中のガチャのピックアップ内容と開催期間を一覧で確認できます。終了済みのガチャもまとめています。">
  <link rel="canonical" href="${SITE_URL}/gacha/"><link rel="stylesheet" href="../style.css">
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7841397391542171" crossorigin="anonymous"></script>
</head><body><header><div class="header-inner"><a href="../index.html" class="logo"><img src="../img/site/logo.png" alt="LINEモンスターファーム徹底攻略" width="260" height="125"></a><nav><a href="../monsters.html">モンスター<span class="nav-sub">一覧</span></a><a href="../assist.html">アシストカード<span class="nav-sub">一覧</span></a><a href="index.html" class="active">開催中ガチャ<span class="nav-sub">一覧</span></a></nav></div></header>
<main class="container"><p class="page-breadcrumb"><a href="../index.html">トップ</a> &gt; 開催中ガチャ一覧</p><h1 class="page-title">開催中ガチャ一覧</h1>${section('開催予定', upcoming)}${section('開催中', current)}${section('終了', ended)}</main>
<footer>&copy; 2026 LINEモンスターファーム徹底攻略 ／ 非公式ファンサイト ／ <a href="../profile.html" style="color:#aaa;text-decoration:none;">管理人プロフィール</a> ／ <a href="../contact.html" style="color:#aaa;text-decoration:none;">お問い合わせ</a> ／ <a href="../privacy.html" style="color:#aaa;text-decoration:none;">プライバシーポリシー</a></footer></body></html>
`;
}

function writeIfChangedAt(outputRoot, relativePath, html, dryRun) {
  const absolutePath = path.join(outputRoot, relativePath);
  if (!fs.existsSync(absolutePath)) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
      fs.writeFileSync(absolutePath, html);
    }
    return 'new';
  }
  if (fs.readFileSync(absolutePath, 'utf8') === html) return 'unchanged';
  if (!dryRun) fs.writeFileSync(absolutePath, html);
  return 'updated';
}

function buildGachaPages({
  root = REPO,
  outputRoot = root,
  dryRun = false,
  now,
  gachaDb,
  typeDb,
  monsterDb,
  editorialDb = [],
  cardDb,
  indexSource = null,
  rerollSource = null,
}) {
  const issues = validateGachaData({ root, gachaDb, typeDb, monsterDb, cardDb });
  if (issues.length) throw new Error(`ガチャDB検査FAIL:\n${issues.join('\n')}`);
  if (indexSource !== null) {
    replaceMarkerBlock(indexSource, 'UPDATES', null, 'js', 'index.html');
    replaceMarkerBlock(indexSource, 'UPCOMING', null, 'html', 'index.html');
    replaceMarkerBlock(indexSource, 'PICKUP:MONSTER', null, 'html', 'index.html');
    replaceMarkerBlock(indexSource, 'PICKUP:CARD', null, 'html', 'index.html');
    replaceMarkerBlock(indexSource, 'NAV', null, 'html', 'index.html');
  }
  if (rerollSource !== null) replaceMarkerBlock(rerollSource, 'REROLL', null, 'html', 'reroll.html');
  const published = publishedGachas(gachaDb);
  if (!published.length) return { pages: [], sitemapPages: [], outputs: [], indexHtml: null };
  if (!now || !Number.isFinite(Date.parse(now))) throw new Error('ガチャ一覧生成には有効な基準時刻 now が必要です');
  const context = {
    root,
    monstersById: new Map(monsterDb.map(monster => [monster.id, monster])),
    editorialById: new Map(editorialDb.map(entry => [entry.id, entry])),
    cardsById: new Map(cardDb.map(card => [card.cardId, card])),
  };
  const pages = published.map(gacha => {
    const rendered = renderGachaDetail(gacha, context);
    return {
      ...rendered,
      gachaId: gacha.gachaId,
      path: `gacha/${gacha.gachaId}.html`,
      priority: '0.7',
    };
  });
  const indexHtml = renderGachaIndex(published, now);
  const outputs = pages.map(page => ({ path: page.path, state: writeIfChangedAt(outputRoot, page.path, page.html, dryRun) }));
  outputs.push({ path: 'gacha/index.html', state: writeIfChangedAt(outputRoot, 'gacha/index.html', indexHtml, dryRun) });
  const active = currentGachas(published, now);
  let integratedIndex = indexSource;
  let integratedReroll = rerollSource;
  if (indexSource !== null) {
    integratedIndex = replaceMarkerBlock(integratedIndex, 'UPDATES', renderGachaUpdates(published, context), 'js', 'index.html');
    integratedIndex = replaceMarkerBlock(integratedIndex, 'UPCOMING', renderTopUpcomingGachas(published, now), 'html', 'index.html');
    integratedIndex = replaceMarkerBlock(integratedIndex, 'PICKUP:MONSTER', renderTopMonsterPickups(active, context), 'html', 'index.html');
    integratedIndex = replaceMarkerBlock(integratedIndex, 'PICKUP:CARD', renderTopCardPickups(active, context), 'html', 'index.html');
    integratedIndex = replaceMarkerBlock(integratedIndex, 'NAV', '      <a href="gacha/" class="menu-link">\n        <span class="icon">🎰</span> 開催中ガチャ一覧\n      </a>', 'html', 'index.html');
    outputs.push({ path: 'index.html', state: writeIfChangedAt(outputRoot, 'index.html', integratedIndex, dryRun) });
  }
  const rerollGacha = selectRerollGacha(published, now);
  if (rerollSource !== null && rerollGacha) {
    integratedReroll = replaceMarkerBlock(integratedReroll, 'REROLL', renderReroll(rerollGacha, context), 'html', 'reroll.html');
    outputs.push({ path: 'reroll.html', state: writeIfChangedAt(outputRoot, 'reroll.html', integratedReroll, dryRun) });
  }
  return {
    pages,
    indexHtml,
    integratedIndex,
    integratedReroll,
    rerollGacha,
    outputs,
    sitemapPages: [
      { canonical: `${SITE_URL}/gacha/`, priority: '0.6' },
      ...pages.filter(page => page.indexable).map(page => ({ canonical: page.canonical, priority: page.priority })),
    ],
  };
}

// hidden は「準備中」のときだけ true で持つ。false や文字列は書かない約束なので、true以外はFAILにする。
function validateHiddenFlags(entries, fileName, idKey) {
  return entries
    .filter(entry => Object.prototype.hasOwnProperty.call(entry, 'hidden') && entry.hidden !== true)
    .map(entry => `${fileName}: ${entry[idKey]} の hidden は true だけを書けます（公開時は項目ごと省く）`);
}

// 準備中の体・カードは生成しない。既に公開済みのページがある状態で準備中へ戻すと、
// 古いページが残ったままsitemapからだけ消えるため、ビルドを止めて管理画面で戻してもらう。
function assertHiddenNotPublished(root, relativePaths, label) {
  const published = relativePaths.filter(relativePath => fs.existsSync(path.join(root, relativePath)));
  if (published.length) {
    throw new Error(`公開済みの${label}は準備中に戻せません（管理画面で準備中のチェックを外してください）: ${published.join(', ')}`);
  }
}

function createDetailEntries(inputs) {
  const editorialById = new Map(inputs.editorial.map(entry => [entry.id, entry]));
  return inputs.monsters.map(monster => {
    return editorialById.get(monster.id) || {
      id: monster.id,
      name: monster.name,
      explanation: '',
      explanationLength: 0,
      formations: [],
    };
  });
}

function resolveBuildNow() {
  return process.env.GACHA_BUILD_NOW || new Date().toISOString();
}

// モン類ページの生成条件（build-spec 3-3）：所属1体以上。
// taxonomy.json の運営者の文は任意で、あれば出す（形が崩れていれば出さずにログへ理由を書く）。
function gateMonTypes(inputs) {
  const taxonomyMonTypes = inputs.taxonomy && inputs.taxonomy.monTypes
    ? inputs.taxonomy.monTypes
    : {};
  const monTypeNames = new Map(
    inputs.monsters.map(monster => [monster.monSlug, monster.mon])
  );

  return MON_ORDER.map(slug => {
    const name = monTypeNames.get(slug) || slug;
    const reasons = [];
    const notes = [];
    const memberCount = inputs.monsters.filter(monster => monster.monSlug === slug).length;
    if (!memberCount) reasons.push('所属モンスターが0体です');

    const entry = taxonomyMonTypes[slug] || null;
    const sections = entry && Array.isArray(entry.sections)
      ? entry.sections.filter(section => section && section.heading
        && Array.isArray(section.items) && section.items.some(item => item && String(item.body || '').trim()))
      : [];
    // 掲載カードは公開中のカード詳細があるものだけ。無ければリンク切れになるので止める
    const publicCardIds = new Set((inputs.publicAssistCards || []).map(card => card.cardId));
    const cardGroups = entry && Array.isArray(entry.cardGroups)
      ? entry.cardGroups.filter(group => group && group.heading && Array.isArray(group.cardIds) && group.cardIds.length)
      : [];
    for (const group of cardGroups) {
      for (const cardId of group.cardIds) {
        if (!publicCardIds.has(cardId)) {
          throw new Error(`taxonomy.json の ${slug}「${group.heading}」に公開中でないカードIDがあります: ${cardId}`);
        }
      }
    }
    if (!entry) notes.push('運営者の文なし（taxonomy.json に項目がありません）');
    else if (!sections.length) notes.push('運営者の文なし（sections に本文がありません）');
    const totalLength = sections.reduce((sectionTotal, section) => {
      return sectionTotal + section.items.reduce((itemTotal, item) => {
        return itemTotal + String(item.subheading || '').length + String(item.body || '').length;
      }, 0);
    }, 0);
    return {
      slug,
      name: (entry && entry.name) || name,
      entry,
      sections,
      cardGroups,
      totalLength,
      memberCount,
      reasons,
      notes,
      eligible: reasons.length === 0,
    };
  });
}

function createBuildContext(inputs, eligibleMonTypes, eligibleBloods) {
  const eligibleMonSlugs = new Set(eligibleMonTypes.map(monType => monType.slug));
  const generatedPaths = new Set([
    ...inputs.monsters.map(monster => monster.url.replace(/^\//, '')),
    ...eligibleMonTypes.map(monType => `monsters/${monType.slug}/index.html`),
    ...eligibleBloods.map(blood => `monsters/${blood.monSlug}/${blood.slug}/index.html`),
  ]);
  // 詳細ページは血統ページより先に描画するため、参照に必要なものを先に用意する。
  const bloodPageByBlood = new Map(eligibleBloods.map(blood => [blood.blood, blood]));
  const skillsByBlood = new Map(eligibleBloods.map(blood => [blood.blood, blood.skills]));
  const abilityById = new Map(
    selectCurrentVersions(
      (inputs.skillAbilitiesJson && inputs.skillAbilitiesJson.abilities) || [],
      abilityVersionKey
    ).map(ability => [String(ability.abilityId), ability])
  );
  const buffById = new Map(
    ((inputs.skillBuffsJson && inputs.skillBuffsJson.buffs) || [])
      .map(buff => [String(buff.buffId), buff])
  );
  const skippedEmptyFormations = inputs.editorial.flatMap(entry => {
    const monster = inputs.monsterById.get(entry.id);
    return (entry.formations || [])
      .filter(isEmptyFormation)
      .map(formation => ({
        id: entry.id,
        name: monster.name,
        title: formation.title || 'おすすめ編成',
      }));
  });
  const basicsList = (inputs.basicsJson && inputs.basicsJson.monsters) || [];
  const basicsById = new Map(basicsList.map(entry => [entry.id, entry]));
  const saleById = new Map(((inputs.saleJson && inputs.saleJson.monsters) || []).map(entry => [entry.id, entry]));
  const zukanById = new Map(((inputs.zukanJson && inputs.zukanJson.monsters) || []).map(entry => [entry.id, entry]));
  return {
    ...inputs,
    eligibleMonSlugs,
    eligibleMonTypes,
    eligibleBloods,
    bloodPageByBlood,
    basicsById,
    zukanById,
    saleById,
    skillsByBlood,
    abilityById,
    buffById,
    editorialById: new Map(inputs.editorial.map(entry => [entry.id, entry])),
    indexableDetailIds: new Set(),
    generatedPaths,
    fallbackImages: new Map(),
    missingCardIds: new Set(),
    skippedEmptyFormations,
    linkTargets: [],
  };
}

function resolveImage(id, context, rootPrefix = ROOT_PREFIX) {
  const runtime = context.runtimeById.get(id);
  if (runtime && runtime.localImg) {
    return {
      url: `${rootPrefix}monster/${runtime.localImg}`,
      filename: path.basename(runtime.localImg),
      source: 'localImg',
    };
  }
  if (context.images[id]) {
    return {
      url: `${rootPrefix}monster/${context.images[id]}`,
      filename: path.basename(context.images[id]),
      source: 'assignments',
    };
  }
  if (runtime && runtime.gwImg) {
    const monster = context.monsterById.get(id);
    context.fallbackImages.set(id, monster ? monster.name : id);
    return {
      url: `https://img.gamewith.jp/article_tools/monsterfarm-line/gacha/Lmonfar_monster_${runtime.gwImg}.png`,
      filename: null,
      source: 'gamewith',
    };
  }
  // 画像未登録の体（公開済みでも）はNO IMAGEを出す
  return { url: `${rootPrefix}${NO_IMAGE}`, filename: null, source: null };
}

// releasedAt を比較用キーへ正規化する。YYYY-MM はその月の01日、
// 空・不正は '' として最後尾に回す。
function releasedAtKey(value) {
  // CMSは YYYY-MM-DD / YYYY-MM / YYYY/MM/DD / YYYY/MM のいずれかで実装日を返す。
  const text = String(value || '').trim().replace(/\//g, '-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}$/.test(text)) return `${text}-01`;
  return '';
}

function renderMonsterCards(context) {
  // 第1キー: releasedAt 降順（空は最後尾） / 第2キー: arrayIndex 昇順
  const sortedMonsters = context.monsters
    .map(monster => ({
      monster,
      runtime: context.runtimeById.get(monster.id),
      releasedKey: releasedAtKey((context.editorialById.get(monster.id) || {}).releasedAt),
    }))
    .sort((a, b) => {
      if (a.releasedKey !== b.releasedKey) {
        if (!a.releasedKey) return 1;
        if (!b.releasedKey) return -1;
        return b.releasedKey.localeCompare(a.releasedKey);
      }
      return a.monster.arrayIndex - b.monster.arrayIndex;
    });

  return sortedMonsters.map(({ monster, runtime }) => {
    const image = resolveImage(monster.id, context, '').url;
    const aura = runtime ? runtime.aura : monster.aura;
    const mon = runtime && runtime.mon ? runtime.mon : monster.mon;
    const limited = runtime ? !!runtime.limited : !!monster.limited;
    const href = monster.url.replace(/^\//, '');
    return renderMonCard({
      href,
      image,
      name: monster.name,
      aura,
      mon,
      subBlood: monster.subBlood,
      limitedLabel: limitedLabelOf(runtime || monster),
      indent: '    ',
      extraClass: 'monster-card',
      attrs: ` data-aura="${escapeHtml(aura)}" data-limited="${limited ? '1' : '0'}" data-mon="${escapeHtml(mon)}"`,
    });
  }).join('\n');
}

function renderMonsterIndex(source, context) {
  const startMarker = '    <!-- BUILD:MONSTER-CARDS:START -->';
  const endMarker = '    <!-- BUILD:MONSTER-CARDS:END -->';
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error('monsters.html のモンスターカード生成マーカーが見つかりません');
  }
  if (source.indexOf(startMarker, start + startMarker.length) !== -1
      || source.indexOf(endMarker, end + endMarker.length) !== -1) {
    throw new Error('monsters.html のモンスターカード生成マーカーが重複しています');
  }
  const cards = renderMonsterCards(context);
  const withCards = source.slice(0, start + startMarker.length)
    + `\n${cards}\n`
    + source.slice(end);
  return renderMonsterCount(renderMonsterIndexPicker(withCards, context), context.monsters.length);
}

// トップの「モン類から探す」（2026-10-14〜生成）。体数は所属の実数、アイコンはモン類アイコン
function renderTopMonTypeNav(source, context) {
  const startMarker = '<!-- BUILD:MON-TYPE-NAV:START -->';
  const endMarker = '<!-- BUILD:MON-TYPE-NAV:END -->';
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start
      || source.indexOf(startMarker, start + 1) !== -1 || source.indexOf(endMarker, end + 1) !== -1) {
    throw new Error('index.html の BUILD:MON-TYPE-NAV マーカーはSTART・END各1個が必要です');
  }
  const links = context.eligibleMonTypes.map(monType => {
    addLink(context, `monsters/${monType.slug}/index.html`);
    const count = context.monsters.filter(monster => monster.monSlug === monType.slug).length;
    return `      <a href="monsters/${escapeHtml(monType.slug)}/" class="menu-link menu-link--go">
        <span class="icon">${renderMonTypeIcon(monType.slug, '', 28)}</span> ${escapeHtml(monType.name)}（${count}体）
      </a>`;
  }).join('\n');
  return source.slice(0, start + startMarker.length) + `\n${links}\n` + source.slice(end);
}

// 「血統から探す」枠（build-spec 5-5）。全モン類の血統をアイコンで並べ、モン類名はモン類ページへ送る。
function renderMonsterIndexPicker(source, context) {
  const startMarker = '    <!-- BUILD:BLOOD-PICKER:START -->';
  const endMarker = '    <!-- BUILD:BLOOD-PICKER:END -->';
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error('monsters.html の血統枠生成マーカーが見つかりません');
  }
  if (source.indexOf(startMarker, start + startMarker.length) !== -1
      || source.indexOf(endMarker, end + endMarker.length) !== -1) {
    throw new Error('monsters.html の血統枠生成マーカーが重複しています');
  }
  const picker = renderBloodPicker(context, { where: 'root', monSlugs: MON_ORDER, showHeads: true, indent: '    ' });
  return source.slice(0, start + startMarker.length)
    + `\n${picker}\n`
    + source.slice(end);
}

// 説明文中のモンスター総数を実数へ差し替える。
function renderMonsterCount(source, count) {
  const startMarker = '<!-- BUILD:MONSTER-COUNT:START -->';
  const endMarker = '<!-- BUILD:MONSTER-COUNT:END -->';
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);
  if (start === -1 || end === -1 || end < start) {
    throw new Error('monsters.html のモンスター総数マーカーが見つかりません');
  }
  if (source.indexOf(startMarker, start + startMarker.length) !== -1
      || source.indexOf(endMarker, end + endMarker.length) !== -1) {
    throw new Error('monsters.html のモンスター総数マーカーが重複しています');
  }
  return source.slice(0, start + startMarker.length) + String(count) + source.slice(end);
}

function renderRedirectMap(monsters) {
  const entries = [...monsters]
    .sort((a, b) => a.arrayIndex - b.arrayIndex)
    .map(monster => {
      const destination = monster.url.replace(/^\/monsters\//, '');
      return `  ${JSON.stringify(String(monster.arrayIndex))}: ${JSON.stringify(destination)}`;
    });
  return `/* このファイルは build.js が自動生成しています。直接編集しないでください。 */
window.LMF_REDIRECT_MAP = {
${entries.join(',\n')}
};
`;
}

function addLink(context, target) {
  context.linkTargets.push(target);
}

function rootLink(context, file, label, rootPrefix = ROOT_PREFIX) {
  addLink(context, file);
  return `<a href="${rootPrefix}${file}">${escapeHtml(label)}</a>`;
}

// フッターの運営者・お問い合わせ・プライバシーの3リンク。トップ（index.html）とそろえる（verify.js 検査で確認）
function siteFooterLinks(context, rootPrefix = ROOT_PREFIX) {
  return [
    ['profile.html', '管理人プロフィール'],
    ['contact.html', 'お問い合わせ'],
    ['privacy.html', 'プライバシーポリシー'],
  ].map(([file, label]) => {
    addLink(context, file);
    return `<a href="${rootPrefix}${file}" style="color:#aaa;text-decoration:none;">${label}</a>`;
  }).join(' ／ ');
}

// ヘッダーのナビ用。狭い画面で「一覧」を2行目へ落とすため span で包む
function navLink(context, file, label, rootPrefix = ROOT_PREFIX) {
  addLink(context, file);
  const html = escapeHtml(label).replace(/一覧$/, '<span class="nav-sub">一覧</span>');
  return `<a href="${rootPrefix}${file}">${html}</a>`;
}

function detailLink(context, monster, label) {
  const target = monster.url.replace(/^\//, '');
  addLink(context, target);
  return `<a href="${monster.id}.html">${escapeHtml(label)}</a>`;
}

function breadcrumbJson(monster, context) {
  const itemListElement = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'LINEモンスターファーム徹底攻略',
      item: `${SITE_URL}/`,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'モンスター一覧',
      item: `${SITE_URL}/monsters.html`,
    },
  ];
  if (context.eligibleMonSlugs.has(monster.monSlug)) {
    itemListElement.push({
      '@type': 'ListItem',
      position: 3,
      name: monster.mon,
      item: `${SITE_URL}/monsters/${monster.monSlug}/`,
    });
  }
  if (context.bloodPageByBlood && context.bloodPageByBlood.has(monster.blood)) {
    itemListElement.push({
      '@type': 'ListItem',
      position: itemListElement.length + 1,
      name: `${monster.blood}種`,
      item: `${SITE_URL}/monsters/${monster.monSlug}/${monster.bloodSlug}/`,
    });
  }
  itemListElement.push({
    '@type': 'ListItem',
    position: itemListElement.length + 1,
    name: monster.name,
    item: `${SITE_URL}${monster.url}`,
  });
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement,
  });
}

function absoluteAuthorUrl(authorUrl) {
  const value = String(authorUrl || '').trim();
  if (!value) return '';
  if (/^https?:\/\//.test(value)) return value;
  return `${SITE_URL}/${value.replace(/^\//, '')}`;
}

function articleJson(monster, entry) {
  if (!hasAuthoredExplanation(entry)) return '';
  const author = {
    '@type': 'Person',
    name: String(entry.author).trim(),
  };
  const authorUrl = absoluteAuthorUrl(entry.authorUrl);
  if (authorUrl) author.url = authorUrl;

  const article = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: `${monster.name}（${monster.blood}・${monster.mon}）`,
    author,
  };
  const contributors = contributorNames(entry);
  if (contributors.length) {
    article.contributor = contributors.map(name => ({ '@type': 'Person', name }));
  }
  if (entry.createdAt) article.datePublished = entry.createdAt;
  if (entry.updatedAt) article.dateModified = entry.updatedAt;
  article.publisher = {
    '@type': 'Organization',
    name: 'LINEモンスターファーム徹底攻略',
  };
  article.mainEntityOfPage = `${SITE_URL}${monster.url}`;
  return JSON.stringify(article).replace(/</g, '\\u003c');
}

function monTypeBreadcrumbJson(monType) {
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'LINEモンスターファーム徹底攻略',
        item: `${SITE_URL}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'モンスター一覧',
        item: `${SITE_URL}/monsters.html`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: monType.name,
        item: `${SITE_URL}/monsters/${monType.slug}/`,
      },
    ],
  });
}

function renderFormationCard(id, context) {
  const card = id ? context.cardsData[id] : null;
  if (!card) {
    if (id) context.missingCardIds.add(id);
    return `<div class="f-card"><div class="f-card-placeholder">？</div><div class="f-card-name">${escapeHtml(id || '未設定')}</div></div>`;
  }
  return `<div class="f-card">
            <img src="${ROOT_PREFIX}assist-cards/${escapeHtml(id)}.${escapeHtml(card.ext)}" alt="${escapeHtml(card.name)}">
            <div class="f-card-name">${escapeHtml(card.name)}</div>
          </div>`;
}

function renderFormation(formation, context) {
  const cards = Array.from({ length: 5 }, (_, index) => {
    return (formation.cards || [])[index] || '';
  });
  return `<div class="formation-item">
        <div class="formation-item-name">${escapeHtml(formation.title || 'おすすめ編成')}</div>
        <div class="formation-row">
          <div class="formation-deck-cards">
            ${cards.map(id => renderFormationCard(id, context)).join('\n            ')}
          </div>
          <div class="rental-sep">
            <div class="rental-sep-line"></div>
            <div class="rental-sep-label">レンタル</div>
          </div>
          ${renderFormationCard(formation.rental || '', context)}
        </div>
      </div>`;
}

function isEmptyFormation(formation) {
  const cards = formation.cards || [];
  return cards.every(id => !id) && !formation.rental;
}

// カード詳細の「このカードの能力が登場するモンスター解説」（build-spec 12-6）。cardId → 節のHTML。
// 解説の本文は転載せず、登場する能力の名前とリンクだけを出す。
function createCardMentionRenderer(abilities, context) {
  const mentions = findCardMentions(abilities, context.monsters.map(monster => {
    const entry = context.editorialById.get(monster.id) || {};
    return { id: monster.id, explanation: entry.explanation, releasedAt: entry.releasedAt };
  }));
  return cardId => {
    const hits = mentions.get(cardId) || [];
    if (!hits.length) return '';
    const cards = hits.slice(0, MAX_MENTION_MONSTERS).map(({ id, names }) => {
      const monster = context.monsterById.get(id);
      const runtime = context.runtimeById.get(id);
      const href = monster.url.replace(/^\//, '');
      addLink(context, href);
      return renderMonCard({
        href: `../${href}`,
        image: resolveImage(id, context, '../').url,
        name: monster.name,
        aura: runtime ? runtime.aura : monster.aura,
        mon: monster.mon,
        limitedLabel: limitedLabelOf(runtime || monster),
        indent: '      ',
        meta: names.join('・'),
      });
    }).join('\n');
    const rest = hits.length - MAX_MENTION_MONSTERS;
    return `
  <section class="section assist-mentions">
    <h2 class="section-title">このカードの能力が登場するモンスター解説</h2>
    <div class="mon-card-grid">
${cards}
    </div>${rest > 0 ? `
    <p class="assist-mentions-rest">ほか${rest}体の解説にも登場します。</p>` : ''}
  </section>`;
  };
}

function relatedMonsters(monster, context) {
  const sameBlood = context.monsters
    .filter(candidate => candidate.blood === monster.blood)
    .sort((a, b) => Number(a.id) - Number(b.id));
  const index = sameBlood.findIndex(candidate => candidate.id === monster.id);
  return sameBlood.slice(Math.max(0, index - 2), index)
    .concat(sameBlood.slice(index + 1, index + 3));
}

function renderRelatedCard(monster, context) {
  const runtime = context.runtimeById.get(monster.id);
  const image = resolveImage(monster.id, context).url;
  addLink(context, monster.url.replace(/^\//, ''));
  return renderMonCard({
    href: `${monster.id}.html`,
    image,
    name: monster.name,
    aura: runtime ? runtime.aura : monster.aura,
    mon: monster.mon,
    subBlood: monster.subBlood,
    limitedLabel: limitedLabelOf(runtime || monster),
    indent: '        ',
  });
}

// モンスター詳細に出す技。血統共通技の全量は出さない（血統ページと重複するため）。
// 固有技とそのモンスターが解放できる技だけを出し、詳細は血統ページのアンカーへ送る。
function skillsForMonster(monster, context) {
  const skills = context.skillsByBlood.get(monster.blood) || [];
  const unique = skills.filter(skill => skill.unique && (skill.owners || []).includes(monster.id));
  const unlocks = skills.filter(skill => (skill.unlockedBy || []).some(entry => String(entry.monsterId) === monster.id));
  // 技そのものではなく、技についた技能力の解放元になっている場合
  const abilityUnlocks = [];
  for (const skill of skills) {
    for (const link of skill.abilities || []) {
      if (link.unlock && String(link.unlock.monsterId) === monster.id) {
        abilityUnlocks.push({ skill, link });
      }
    }
  }
  return { unique, unlocks, abilityUnlocks };
}

function skillAnchor(skill) {
  // 血統ページは詳細ページと同じディレクトリにある。リンクは canonical と同じ末尾スラッシュの形にする
  return `./#${escapeHtml(skill.skillId)}`;
}

// モンスター詳細の技1行。アイコンがある技だけ、左端に行の高さいっぱいのアイコンを置き、
// 文字をまとめて右へ寄せる。無い技は従来のマークアップのまま（見た目を変えない）。
function renderSkillLine(skill, context, lines) {
  const tone = SKILL_TYPE_TONE[skill.skillType];
  // 技名のリンクを枠全体へ広げる（CSSの .skill-line--link）。リンクが無い行には付けない
  const linkClass = lines.some(line => line.includes('class="skill-line-name" href=')) ? ' skill-line--link' : '';
  const toneClass = (tone ? ` skill-line--${tone}` : '') + linkClass;
  const icon = renderSkillIcon(skill, context, 'skill-icon skill-icon--line');
  if (!icon) {
    return `      <li class="skill-line${toneClass}">
${lines.map(line => `        ${line}`).join('\n')}
      </li>`;
  }
  return `      <li class="skill-line${toneClass} skill-line--has-icon">
        ${icon}
        <div class="skill-line-body">
${lines.map(line => `          ${line}`).join('\n')}
        </div>
      </li>`;
}

function renderSkillSummaryRow(skill, context) {
  const move = skill.moveTo ? `／${escapeHtml(skill.range)}→${escapeHtml(skill.moveTo)}` : '';
  const abilities = (skill.abilities || [])
    .map(link => (context.abilityById.get(String(link.abilityId)) || {}).name)
    .filter(Boolean)
    .map(escapeHtml)
    .join('・');
  return renderSkillLine(skill, context, [
    `<a class="skill-line-name" href="${skillAnchor(skill)}"><span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span>${escapeHtml(skill.name)}</a>`,
    `<span class="skill-line-meta">${escapeHtml(skill.range)}距離ランク${skill.rank}／${escapeHtml(skill.skillType)}／ガッツ${skill.guts}${move}</span>`,
    ...(abilities ? [`<span class="skill-line-abilities">技能力：${abilities}</span>`] : []),
  ]);
}

function renderMonsterSkillSections(monster, context) {
  const bloodPage = context.bloodPageByBlood.get(monster.blood);
  if (!bloodPage) return { own: '', blood: '' };
  const { unique, unlocks, abilityUnlocks } = skillsForMonster(monster, context);
  const bloodHref = './';
  const uniqueSection = unique.length
    ? `

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">固有技</h2>
    </div>
    <p class="skill-section-lead">${escapeHtml(monster.name)}が使える、${escapeHtml(monster.blood)}種の中でも限られたモンスターだけの技です。</p>
    <ul class="skill-line-list">
${unique.map(skill => renderSkillSummaryRow(skill, context)).join('\n')}
    </ul>
  </div>`
    : '';
  const unlockSection = unlocks.length
    ? `

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(monster.name)}のレア度上昇で解放できる技</h2>
    </div>
    <ul class="skill-line-list">
${unlocks.map(skill => {
    const entry = (skill.unlockedBy || []).find(item => String(item.monsterId) === monster.id);
    const owner = skill.unique
      ? (skill.owners || [])
        .map(id => monsterNameOf(context, id))
        .filter(Boolean).map(escapeHtml).join('、')
      : `${escapeHtml(monster.blood)}種の全モンスター`;
    return renderSkillLine(skill, context, [
      `<a class="skill-line-name" href="${skillAnchor(skill)}"><span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span>${escapeHtml(skill.name)}</a>`,
      `<span class="skill-line-req">★${entry ? entry.rarity : '?'}以上で登録可能</span>`,
      `<span class="skill-line-meta">${escapeHtml(skill.range)}距離ランク${skill.rank}／${escapeHtml(skill.skillType)}／ガッツ${skill.guts}／使えるのは${owner}</span>`,
    ]);
  }).join('\n')}
    </ul>
  </div>`
    : '';
  const abilityUnlockSection = abilityUnlocks.length
    ? `

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(monster.name)}のレア度上昇で解放できる技能力</h2>
    </div>
    <p class="skill-section-lead">技そのものではなく、技についた技能力が解放されます。</p>
    <ul class="skill-line-list">
${abilityUnlocks.map(({ skill, link }) => {
    const ability = context.abilityById.get(String(link.abilityId)) || {};
    return `      <li class="skill-line skill-line--link${SKILL_TYPE_TONE[skill.skillType] ? ` skill-line--${SKILL_TYPE_TONE[skill.skillType]}` : ''}">
        <a class="skill-line-name" href="${skillAnchor(skill)}"><span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span>${escapeHtml(ability.name || link.abilityId)}</a>
        <span class="skill-line-req">★${link.unlock.level}以上で解放</span>
        <span class="skill-line-meta">${escapeHtml(skill.name)}（${escapeHtml(skill.range)}距離ランク${skill.rank}）の技能力</span>
      </li>`;
  }).join('\n')}
    </ul>
  </div>`
    : '';
  addLink(context, `monsters/${monster.monSlug}/${monster.bloodSlug}/index.html`);
  const bloodLink = `

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">${escapeHtml(monster.blood)}種の技</h2>
    </div>
    <p class="skill-section-lead">技は血統ごとに共通です。${escapeHtml(monster.blood)}種が覚える技の一覧は血統ページにまとめています。</p>
    <div class="menu-grid menu-grid--single">
      <a class="menu-link menu-link--go" href="${bloodHref}">${renderBloodLinkIcon(context, monster.bloodSlug, ROOT_PREFIX)}<span>${escapeHtml(monster.blood)}種の技一覧<span class="nowrap">（${formatBloodSkillCount(bloodPage)}）</span></span></a>
    </div>
  </div>`;
  // 種の技は血統共通なので、詳細ページの下（同じ血統のモンスターの前）へ分けて置く（P-008-1）
  return { own: `${uniqueSection}${unlockSection}${abilityUnlockSection}`, blood: bloodLink };
}

function renderBasicsRankList(entries) {
  return entries.map(entry => `${escapeHtml(entry.label)}<b class="basics-rank basics-rank-${escapeHtml(entry.rank)}">${escapeHtml(entry.rank)}</b>`).join('・');
}

function renderBasicsAptitude(title, entries) {
  const { strong, weak } = basics.classifyRanks(entries);
  const gridClass = entries.length === 4 ? ' basics-grid-4' : '';
  const rows = entries.map(entry => `        <div class="basics-cell"><span class="basics-cell-label">${escapeHtml(entry.label)}</span><b class="basics-rank basics-rank-${escapeHtml(entry.rank)}">${escapeHtml(entry.rank)}</b></div>`).join('\n');
  return `
    <div class="basics-block">
      <h3 class="basics-title">${escapeHtml(title)}</h3>
      <div class="basics-grid${gridClass}">
${rows}
      </div>
      <dl class="basics-summary">
        <div><dt>得意（${basics.STRONG_MIN_RANK}以上）</dt><dd>${strong.length ? renderBasicsRankList(strong) : 'なし'}</dd></div>
        <div><dt>苦手（${basics.WEAK_MAX_RANK}以下）</dt><dd>${weak.length ? renderBasicsRankList(weak) : 'なし'}</dd></div>
      </dl>
    </div>`;
}

// 適性データの見出し直下に置く評価カード。アシストカード詳細の「管理者による評価」と同じ見た目
function renderBasicsRatingCards(ratings) {
  return `
    <div class="basics-rating-grid">
${ratings.map(rating => `      <div class="basics-rating-card">
        <div class="basics-rating-label">${escapeHtml(rating.label)}</div>
        <span class="basics-rating-value">${escapeHtml(basics.formatScore(rating.value))}</span><span class="basics-rating-max">/ 5.0</span>
      </div>`).join('\n')}
    </div>`;
}

/**
 * 基礎データ（素質・特徴）と適性データ（地形適性・間合い適性）。5-11 を参照。
 * 生の値は monster-basics.json、評価は src/lib/monster-basics.js の式で毎回計算する。
 * データが無いモンスターはセクションごと出さない。グループごとに揃っている分だけ出す。
 */
function renderMonsterBasics(monster, context, zukanBlock = '') {
  const entry = context.basicsById.get(monster.id);
  // 図鑑の段は基礎データ枠の中（特徴の下）に入れる。基礎データが無い体は図鑑だけの節にする（P-008-4）
  const zukanOnly = zukanBlock
    ? `
  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">モンスター図鑑</h2>
    </div>${zukanBlock}
  </div>`
    : '';
  if (!entry) return { basic: zukanOnly, aptitude: '' };
  const basicBlocks = [];

  if (entry.talent) {
    const summary = basics.summarizeTalent(entry.talent);
    const rows = basics.TALENTS.map(field => `        <div class="basics-cell"><span class="basics-cell-label">${escapeHtml(field.label)}</span><b class="basics-percent">${escapeHtml(basics.formatPercent(entry.talent[field.key]))}</b></div>`).join('\n');
    basicBlocks.push(`
    <div class="basics-block">
      <h3 class="basics-title">素質</h3>
      <div class="basics-grid basics-grid-6">
${rows}
      </div>
      <dl class="basics-summary">
        <div><dt>素質合計</dt><dd><span class="basics-score">${escapeHtml(basics.formatPercent(summary.total))}</span></dd></div>
        <div><dt>最高素質</dt><dd>${summary.best.length === basics.TALENTS.length
          ? `なし（全項目 ${escapeHtml(basics.formatPercent(summary.best[0].value))}）`
          : summary.best.map(item => `${escapeHtml(item.label)} ${escapeHtml(basics.formatPercent(item.value))}`).join('・')}</dd></div>
      </dl>
    </div>`);
  }

  const traitRows = [];
  for (const field of basics.TRAIT_RANK_FIELDS) {
    if (entry[field.key] != null) {
      traitRows.push(`        <div class="basics-cell basics-cell-trait-rank"><span class="basics-cell-label">${escapeHtml(field.label)}</span><b class="basics-rank basics-rank-${escapeHtml(entry[field.key])}">${escapeHtml(entry[field.key])}</b></div>`);
    }
  }
  for (const field of basics.TRAIT_ENUM_FIELDS) {
    if (entry[field.key] != null) {
      traitRows.push(`        <div class="basics-cell basics-cell-trait-enum"><span class="basics-cell-label">${escapeHtml(field.label)}</span><b class="basics-text">${escapeHtml(entry[field.key])}</b></div>`);
    }
  }
  // 売却時は基礎データのある体だけ（この関数は基礎データがある体しかここへ来ない）。特徴の最後の項目
  const saleEntry = context.saleById.get(monster.id);
  if (saleEntry && sale.LABELS[saleEntry.sale]) {
    traitRows.push(`        <div class="basics-cell basics-cell-trait-enum basics-cell-sale"><span class="basics-cell-label">売却時</span><b class="basics-text">${escapeHtml(sale.LABELS[saleEntry.sale])}</b></div>`);
  }
  if (traitRows.length) {
    basicBlocks.push(`
    <div class="basics-block">
      <h3 class="basics-title">特徴</h3>
      <div class="basics-grid basics-grid-trait">
${traitRows.join('\n')}
      </div>
    </div>`);
  }

  const ratings = [];
  const aptitudeBlocks = [];
  if (entry.terrain) {
    ratings.push({ label: '地形適性評価', value: basics.scoreTerrain(entry.terrain) });
    aptitudeBlocks.push(renderBasicsAptitude('地形適性', basics.terrainEntries(entry.terrain)));
  }
  if (entry.range) {
    ratings.push({ label: '間合い適性評価', value: basics.scoreRange(entry.range) });
    aptitudeBlocks.push(renderBasicsAptitude('間合い適性', basics.rangeEntries(entry.range)));
  }

  const basicSection = basicBlocks.length
    ? `
  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">基礎データ</h2>
    </div>${basicBlocks.join('')}${zukanBlock}
  </div>`
    : zukanOnly;
  const aptitudeSection = aptitudeBlocks.length
    ? `
  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">適性データ</h2>
    </div>${renderBasicsRatingCards(ratings)}${aptitudeBlocks.join('')}
    <p class="basics-note">適性評価は当サイト独自の指標です。${basics.STRONG_MIN_RANK}以上は育成でSに届く適性、${basics.WEAK_MAX_RANK}以下はSに届きにくい適性として、高いランクを少し重く見て5.0満点で算出しています。</p>
  </div>`
    : '';
  // 評価解説を基礎データと適性データの間に挟むため、2つに分けて返す（P-008-1）
  return { basic: basicSection, aptitude: aptitudeSection };
}

/**
 * モンスター図鑑（build-spec 5-14・P-008-2）。ゲーム内「モンスター図鑑」の文章を全文そのまま引用し、
 * 運営者が実際に育てた記録（絆レベル・育成回数・累計賞金額）を撮影日つきで添える。
 * 図鑑データの無い体は出さない。育成記録の無い体は記録の段を出さない。
 * 返すのは「基礎データ」枠の中に入れる段（h3。P-008-4）。基礎データの無い体は renderMonsterBasics が単独の節にする。
 */
function renderMonsterZukan(monster, context) {
  const entry = context.zukanById.get(monster.id);
  if (!entry) return '';
  const lines = entry.text.split('\n').map(line => escapeHtml(line)).join('<br>\n        ');
  const provided = entry.provider && entry.provider !== zukan.OWNER
    ? `（図鑑の文章の提供：${escapeHtml(entry.provider)}さん）`
    : '';
  const record = entry.record
    ? `
    <div class="basics-block">
      <h3 class="basics-title">運営者の育成記録</h3>
      <dl class="basics-summary">
        <div><dt>絆レベル</dt><dd>${escapeHtml(zukan.formatBond(entry.record))}</dd></div>
        <div><dt>育成回数</dt><dd>${escapeHtml(zukan.formatNumber(entry.record.raiseCount))}回</dd></div>
        <div><dt>累計賞金額</dt><dd>${escapeHtml(zukan.formatNumber(entry.record.totalPrize))}</dd></div>
      </dl>
      <p class="basics-note">${escapeHtml(entry.capturedAt)}時点。運営者が${escapeHtml(monster.name)}を実際に育てた記録で、ゲーム内のモンスター図鑑に表示される値です。</p>
    </div>`
    : '';
  return `
    <div class="basics-block expl-body">
      <h3 class="basics-title">モンスター図鑑</h3>
      <blockquote>
        ${lines}
      </blockquote>
      <p class="basics-note">出典：LINE：モンスターファーム ゲーム内『モンスター図鑑』より${provided}</p>
    </div>${record}
  </div>`;
}

/**
 * 相性のいいアシスト能力（build-spec 5-12・P15-4b）。選び方は src/lib/ability-recommend.js、
 * 方針は docs/ability-scoring-design.md 5-3。点と順位は出さず、選んだ能力を発売が新しい順に並べる。
 */
/** 同じ主血統・オーラの体をID順に並べたときの順番（言い回しの型をずらす種）。基礎データの有無に関係なく決まるので、登録が増えても変わらない */
function variantSeed(monster, context) {
  if (!context.variantSeedById) {
    context.variantSeedById = new Map();
    const groups = new Map();
    for (const entry of [...context.monsterById.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      const key = `${entry.blood}/${entry.aura}`;
      const n = groups.get(key) || 0;
      groups.set(key, n + 1);
      context.variantSeedById.set(entry.id, n);
    }
  }
  return context.variantSeedById.get(monster.id) || 0;
}

function renderMonsterAbilities(monster, context) {
  const source = context.abilityRecommend;
  if (!source) return { html: '', names: [] };
  const ownSkills = (context.skillsByBlood.get(monster.blood) || [])
    .filter(skill => !skill.unique || (skill.owners || []).includes(monster.id));
  const basicsEntry = context.basicsById.get(monster.id) || null;
  const picked = recommendAbilities({ monster, ownSkills, ...source });
  if (!picked.length) return { html: '', names: [] };
  // 選び方には基礎データを使わない。基礎データのある体だけ、能力ごとの一文と導入文をその体の素質・間合いから書く（src/lib/ability-fit-note.js）
  // 言い回しは同じ主血統・オーラの体の中での順番でずらす（同じグループの3体までは型が必ず違う）
  const seed = variantSeed(monster, context);
  const notes = abilityNotes(picked, basicsEntry, seed);
  const summary = abilitySummary(monster, picked, basicsEntry, seed);
  // 効果の本文は出さない（P-007-③）。同じ説明が60〜100ページに並ぶため、本文はカード詳細のその能力の位置で読む
  const items = picked.map((item, index) => {
    let where = 'イベント報酬';
    let name = `<span class="skill-line-name">${escapeHtml(item.name)}</span>`;
    if (item.card) {
      addLink(context, `cards/${item.card.cardId}.html`);
      const month = item.card.releasedAt ? `・${escapeHtml(String(item.card.releasedAt).slice(0, 7))}` : '';
      where = `<a href="${ROOT_PREFIX}cards/${escapeHtml(item.card.cardId)}.html">${escapeHtml(item.card.name)}</a>（${escapeHtml(item.card.rarity)}${month}）`;
      // カード詳細に出る能力（紐付け済み・確認済み）だけ、能力名からその能力のアンカーへリンクする（scripts/build-assist-pages.js）
      const ability = source.abilityById.get(item.abilityId);
      if (ability && ability.cardId === item.card.cardId && ability.linkStatus === 'resolved' && ability.status === 'verified') {
        name = `<a class="skill-line-name" href="${ROOT_PREFIX}cards/${escapeHtml(item.card.cardId)}.html#${escapeHtml(item.abilityId)}">${escapeHtml(item.name)}</a>`;
      }
    }
    return `      <li class="skill-line">
        ${name}
        <span class="skill-line-meta">入手：${where}／${escapeHtml(item.categories.join('・'))}</span>
      </li>${notes[index] ? `
      <li class="skill-section-lead ability-fit-note">▲ ${escapeHtml(notes[index])}</li>` : ''}`;
  }).join('\n');
  const html = `

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">相性のいいアシスト能力</h2>
    </div>
    <p class="skill-section-lead">${summary ? escapeHtml(summary) : `${escapeHtml(monster.name)}（${escapeHtml(monster.aura)}・${escapeHtml(monster.mon)}・${escapeHtml(monster.blood)}種）が発動できる、アシストカードのイベントで獲得できる能力です。`}</p>
    <ul class="skill-line-list ability-fit-list">
${items}
    </ul>
    <p class="basics-note">※新しいカードの能力から並べています。</p>
  </div>`;
  return { html, names: picked.map(item => item.name) };
}

function renderDetail(entry, context) {
  const monster = context.monsterById.get(entry.id);
  const runtime = context.runtimeById.get(entry.id);
  const title = `${monster.name}（${monster.blood}・${monster.mon}）| LINEモンスターファーム徹底攻略`;
  const canonical = `${SITE_URL}${monster.url}`;
  const image = resolveImage(monster.id, context).url;
  const breadcrumbTop = rootLink(context, 'index.html', 'トップ');
  const breadcrumbMonsters = rootLink(context, 'monsters.html', 'モンスター一覧');
  const breadcrumbMonType = context.eligibleMonSlugs.has(monster.monSlug)
    ? (() => {
      addLink(context, `monsters/${monster.monSlug}/index.html`);
      return `<a href="../">${escapeHtml(monster.mon)}</a>`;
    })()
    : escapeHtml(monster.mon);
  // 血統ページがある血統だけパンくずへ挟む
  const breadcrumbBlood = context.bloodPageByBlood.has(monster.blood)
    ? (() => {
      addLink(context, `monsters/${monster.monSlug}/${monster.bloodSlug}/index.html`);
      return ` &gt; <a href="./">${escapeHtml(monster.blood)}種</a>`;
    })()
    : '';
  const navMonsters = navLink(context, 'monsters.html', 'モンスター一覧');
  const navAssist = navLink(context, 'assist.html', 'アシストカード一覧');
  const navGacha = navLink(context, 'gacha/', '開催中ガチャ一覧');
  const footerLinks = siteFooterLinks(context);
  const nonEmptyFormations = (entry.formations || []).filter(formation => {
    return !isEmptyFormation(formation);
  });
  const byline = renderByline(entry, ROOT_PREFIX);
  const article = articleJson(monster, entry);
  const formations = nonEmptyFormations.length
    ? `
  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">おすすめ編成</h2>
    </div>
    ${nonEmptyFormations.map(formation => renderFormation(formation, context)).join('\n    ')}
  </div>`
    : '';
  const explanation = String(entry.explanation || '').trim()
    ? `
  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">評価解説</h2>
    </div>
    <div class="expl-body">${formatExplanation(entry.explanation)}</div>${byline ? `
    ${byline}` : ''}
  </div>`
    : '';
  const related = relatedMonsters(monster, context);
  const basicsSection = renderMonsterBasics(monster, context, renderMonsterZukan(monster, context));
  const skillSections = renderMonsterSkillSections(monster, context);
  const abilities = renderMonsterAbilities(monster, context);
  const abilitySection = abilities.html;
  // 解説の無い体は、属性と相性のいいアシスト能力から description を作る（体ごとに一意・40〜140字）
  const description = String(entry.explanation || '').trim()
    ? descriptionFrom(entry.explanation)
    : descriptionFrom(`${monster.name}（${monster.aura}オーラ・${monster.mon}・${monster.blood}種）のデータ。${descriptionFact(context.basicsById.get(monster.id))}${context.basicsById.has(monster.id) ? '素質・地形と間合いの適性、' : ''}${monster.name}が発動できるアシスト能力${abilities.names.length ? `（${abilities.names.slice(0, 2).join('・')}など）` : ''}をまとめています。`);
  const gachaAppearances = renderGachaAppearances(
    publishedGachas(context.gachasJson), 'monster', monster.id, ROOT_PREFIX, 'box'
  );
  const limitedLabel = runtime && runtime.limited
    ? runtime.limitedLabel || '限定'
    : '';
  const aura = runtime ? runtime.aura : monster.aura;
  const body = `<body class="monster-detail-page">

<header>
  <div class="header-inner">
    <a href="${ROOT_PREFIX}index.html" class="logo"><img src="${ROOT_PREFIX}img/site/logo.png" alt="LINEモンスターファーム徹底攻略" width="260" height="125"></a>
    <nav>
      ${navMonsters}
      ${navAssist}
      ${navGacha}
    </nav>
  </div>
</header>

<main class="container">
  <p class="page-breadcrumb">${breadcrumbTop} &gt; ${breadcrumbMonsters} &gt; ${breadcrumbMonType}${breadcrumbBlood} &gt; ${escapeHtml(monster.name)}</p>
  <h1 class="page-title">${escapeHtml(monster.name)}</h1>

  <div class="detail-card">
    <div class="detail-img-wrap">${image ? `
      <img class="detail-img" src="${escapeHtml(image)}" alt="${escapeHtml(monster.name)}">` : ''}${limitedLabel ? `
      <span class="detail-limited-badge">${escapeHtml(limitedLabel)}</span>` : ''}
    </div>
    <div class="detail-body">
      <div class="detail-name">${escapeHtml(monster.name)}</div>
      <div class="detail-badges">
        <span class="aura-badge-lg aura-${escapeHtml(aura)}"><span class="aura-dot"></span>${escapeHtml(aura)}オーラ</span>
        <span class="mon-badge">${escapeHtml(monster.mon)}</span>${limitedLabel ? `
        <span class="limited-badge-inline">${escapeHtml(limitedLabel)}</span>` : ''}
      </div>
      <div class="bloodline-row">
        <div class="bloodline-item"><span class="bloodline-label">主血統</span><span class="bloodline-value">${escapeHtml(monster.blood)}</span></div>
        <div class="bloodline-item"><span class="bloodline-label">副血統</span><span class="bloodline-value">${escapeHtml(monster.subBlood)}</span></div>
      </div>
    </div>
  </div>

${basicsSection.basic}${explanation}${basicsSection.aptitude}${skillSections.own}${abilitySection}${skillSections.blood}

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">同じ血統のモンスター</h2>
    </div>
    <div class="mon-card-grid">
${related.map(candidate => renderRelatedCard(candidate, context)).join('\n')}
    </div>
  </div>${gachaAppearances}${formations}

  <div class="section-box">
    <div class="section-header">
      <h2 class="section-title">関連リンク</h2>
    </div>
    <div class="menu-grid">
      <a class="menu-link" href="${ROOT_PREFIX}monsters.html"><span class="icon">👾</span>モンスター一覧</a>
    </div>
  </div>
</main>

<footer>
  &copy; 2026 LINEモンスターファーム徹底攻略 ／ 非公式ファンサイト
  ／ ${footerLinks}
</footer>

</body>
`;
  const contentCharacters = visibleChars(body);
  const hasExplanation = Boolean(String(entry.explanation || '').trim());
  const hasBasics = context.basicsById.has(monster.id);
  const indexable = contentCharacters >= INDEXABLE_THRESHOLD
    && ((hasExplanation && contentCharacters >= DETAIL_EXPLANATION_THRESHOLD) || hasBasics);
  const robotsMeta = indexable
    ? ''
    : '\n  <meta name="robots" content="noindex,follow">';
  const adsense = indexable
    ? '\n  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7841397391542171" crossorigin="anonymous"></script>'
    : '';
  const html = `<!-- このファイルは build.js が自動生成しています。直接編集しないでください。 -->
<!-- 元データ: src/data/monsters-editorial.json / src/data/monster-ids.json -->
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  ${GTM_TAG}
  <link rel="icon" href="${ROOT_PREFIX}favicon.ico" sizes="any">
  <link rel="icon" type="image/png" href="${ROOT_PREFIX}img/site/favicon.png">
  <link rel="apple-touch-icon" href="${ROOT_PREFIX}img/site/apple-touch-icon.png">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">${robotsMeta}
  <link rel="canonical" href="${canonical}">
  <script type="application/ld+json">${breadcrumbJson(monster, context)}</script>${article ? `
  <script type="application/ld+json">${article}</script>` : ''}
  <link rel="stylesheet" href="${ROOT_PREFIX}style.css">
  <link rel="stylesheet" href="${ROOT_PREFIX}monster-detail.css">${adsense}
</head>
${body}</html>
`;
  return { html, indexable, contentCharacters, description };
}

// 解説が無くても基礎データなどでインデックス対象になる体があるので、解説の有無も見る。
// グリッドの振り分けとカードの形を同じ判定にしないと、縦型カードが横型グリッドに入って画像が巨大化する
function hasMonTypeExcerpt(monster, context) {
  const editorial = context.editorialById.get(monster.id);
  return context.indexableDetailIds.has(monster.id)
    && Boolean(editorial && String(editorial.explanation || '').trim());
}

function renderMonTypeCard(monster, context) {
  const runtime = context.runtimeById.get(monster.id);
  const image = resolveImage(monster.id, context, MON_TYPE_ROOT_PREFIX).url;
  const editorial = context.editorialById.get(monster.id);
  const href = `${monster.bloodSlug}/${monster.id}.html`;
  const aura = runtime ? runtime.aura : monster.aura;
  const limitedLabel = limitedLabelOf(runtime || monster);
  addLink(context, monster.url.replace(/^\//, ''));
  // 解説なしは共通の縦型カード、解説ありは横型カード。振り分けは hasMonTypeExcerpt と揃える
  if (!hasMonTypeExcerpt(monster, context)) {
    return renderMonCard({
      href,
      image,
      name: monster.name,
      aura,
      mon: monster.mon,
      subBlood: monster.subBlood,
      limitedLabel,
      indent: '        ',
    });
  }
  const excerpt = `\n            <p class="wide-card-excerpt">${escapeHtml(descriptionFrom(editorial.explanation))}</p>`;
  const content = `${image ? `
          <img class="card-img" src="${escapeHtml(image)}" alt="${escapeHtml(monster.name)}">` : ''}
          <div class="card-info">
            <div class="card-name">${escapeHtml(monster.name)}</div>
            ${renderBadgeRow({
    aura,
    mon: monster.mon,
    limitedLabel,
    small: true,
    indent: '            ',
  })}
            <div class="mon-type-card-meta">副血統：${escapeHtml(monster.subBlood)}</div>${excerpt}
          </div>`;
  return `        <a class="card mon-type-card wide-card" href="${escapeHtml(href)}">${content}
        </a>`;
}

function groupMonTypeMonsters(monsters) {
  const groups = new Map();
  for (const monster of monsters) {
    if (!groups.has(monster.blood)) groups.set(monster.blood, []);
    groups.get(monster.blood).push(monster);
  }
  return [...groups.entries()].map(([blood, members]) => {
    members.sort((a, b) => Number(a.id) - Number(b.id));
    return { blood, members, firstId: Number(members[0].id) };
  }).sort((a, b) => b.members.length - a.members.length || a.firstId - b.firstId);
}

// 血統アイコン。ゲームの血統選択画面と同じ絵（元は img/blood/<slug>.png・144px）を、表示幅64pxで出す。
// ページには表示幅の2倍（128px）に縮めた軽い版 img/blood/128/<slug>.jpg を使う（作り方は build-spec 5-13）。
// 高さは元PNGのヘッダから比率で求め、width/height 属性に書いて読み込み中のずれを防ぐ。
const BLOOD_ICON_DIR = 'img/blood';
const BLOOD_ICON_SMALL_DIR = 'img/blood/128';
const BLOOD_ICON_WIDTH = 64;

function bloodIconOf(context, slug) {
  if (!context.bloodIconSizes) context.bloodIconSizes = new Map();
  if (!context.bloodIconSizes.has(slug)) {
    const file = path.join(REPO, BLOOD_ICON_DIR, `${slug}.png`);
    if (!fs.existsSync(file)) throw new Error(`${BLOOD_ICON_DIR}/${slug}.png がありません`);
    const header = fs.readFileSync(file).subarray(0, 24);
    if (header.length < 24 || header.toString('latin1', 12, 16) !== 'IHDR') {
      throw new Error(`${BLOOD_ICON_DIR}/${slug}.png: PNGとして読めません`);
    }
    const width = header.readUInt32BE(16);
    const height = header.readUInt32BE(20);
    if (!fs.existsSync(path.join(REPO, BLOOD_ICON_SMALL_DIR, `${slug}.jpg`))) {
      throw new Error(`${BLOOD_ICON_SMALL_DIR}/${slug}.jpg がありません（build-spec 5-13 の手順で作る）`);
    }
    context.bloodIconSizes.set(slug, {
      width: BLOOD_ICON_WIDTH,
      height: Math.round(BLOOD_ICON_WIDTH * height / width),
    });
  }
  return { src: `${BLOOD_ICON_SMALL_DIR}/${slug}.jpg`, ...context.bloodIconSizes.get(slug) };
}

// 血統ページへのボタン（menu-link）の左に置く血統アイコン。文字が続くので alt は空にする
function renderBloodLinkIcon(context, slug, rootPrefix) {
  const icon = bloodIconOf(context, slug);
  return `<img class="menu-link-blood-icon" src="${rootPrefix}${icon.src}" alt="" width="32" height="${Math.round(32 * icon.height / icon.width)}" loading="lazy" decoding="async">`;
}

// モン類ごとの血統。並びは BLOOD_ORDER（ゲームの並びが確かめられるまで既存順を使う）。
function bloodsByMonType(context) {
  const result = new Map(MON_ORDER.map(slug => [slug, []]));
  for (const blood of context.idsJson.bloodOrder) {
    const members = context.monsters.filter(monster => monster.blood === blood);
    if (!members.length) continue;
    const monSlug = members[0].monSlug;
    if (!result.has(monSlug)) result.set(monSlug, []);
    result.get(monSlug).push({
      blood,
      slug: context.idsJson.bloodSlug[blood],
      mon: members[0].mon,
      monSlug,
      members,
      bloodPage: context.bloodPageByBlood.get(blood) || null,
    });
  }
  return result;
}

// 血統アイコンの選択枠（monsters.html・モン類ページ・血統ページ共通。CSSは style.css の「共通部品：血統アイコン枠」）。
// 血統ページがある血統はそのページへ、無い血統はモン類ページの血統見出し（#blood-<slug>）へ送る。
// where: 'root'（monsters.html）/ 'monType'（monsters/<mon>/）/ 'blood'（monsters/<mon>/<blood>/）
function renderBloodPicker(context, { where, monSlugs, currentMonSlug = '', currentBlood = '', showHeads = false, indent = '  ' }) {
  const rootPrefix = { root: '', monType: MON_TYPE_ROOT_PREFIX, blood: ROOT_PREFIX }[where];
  const toMonsters = { root: 'monsters/', monType: '../', blood: '../../' }[where];
  const groups = bloodsByMonType(context);
  const hrefFor = item => {
    const sameMonType = item.monSlug === currentMonSlug;
    if (item.bloodPage) {
      addLink(context, `monsters/${item.monSlug}/${item.slug}/index.html`);
      if (sameMonType && where === 'monType') return `${item.slug}/`;
      if (sameMonType && where === 'blood') return `../${item.slug}/`;
      return `${toMonsters}${item.monSlug}/${item.slug}/`;
    }
    if (!context.eligibleMonSlugs.has(item.monSlug)) return '';
    addLink(context, `monsters/${item.monSlug}/index.html`);
    if (sameMonType && where === 'monType') return `#blood-${item.slug}`;
    if (sameMonType && where === 'blood') return `../#blood-${item.slug}`;
    return `${toMonsters}${item.monSlug}/#blood-${item.slug}`;
  };
  // ページ上部に出る monsters.html・モン類ページは即時に読む。血統ページでは末尾の関連ページなので遅延させる
  const lazy = where === 'blood' ? ' loading="lazy"' : '';
  const renderItem = (item, pad) => {
    const icon = bloodIconOf(context, item.slug);
    // 血統ページの「関連ページ」は幅が狭いと技数がはみ出すため、技数は出さない
    const skillMeta = item.bloodPage && where !== 'blood'
      ? `<span class="blood-picker-skill">${(c => `共通技${c.common}${c.unique ? `<br>専用技${c.unique}` : ''}`)(countBloodSkills(item.bloodPage))}</span>`
      : '';
    const inner = `<img class="blood-picker-icon" src="${rootPrefix}${icon.src}" alt="${escapeHtml(item.blood)}" width="${icon.width}" height="${icon.height}"${lazy} decoding="async">`
      + `<span class="blood-picker-name">${escapeHtml(item.blood)}</span>`
      + `<span class="blood-picker-meta">${item.members.length}体${skillMeta}</span>`;
    if (item.blood === currentBlood) {
      return `${pad}<li class="blood-picker-item"><span class="blood-picker-link is-current" aria-current="page">${inner}</span></li>`;
    }
    const href = hrefFor(item);
    const tag = href ? `a class="blood-picker-link${item.bloodPage ? ' has-page' : ''}" href="${escapeHtml(href)}"` : 'span class="blood-picker-link"';
    return `${pad}<li class="blood-picker-item"><${tag}>${inner}</${tag.split(' ')[0]}></li>`;
  };
  const blocks = monSlugs.map(monSlug => {
    const items = groups.get(monSlug) || [];
    if (!items.length) return '';
    const total = items.reduce((sum, item) => sum + item.members.length, 0);
    let head = '';
    if (showHeads) {
      const name = items[0].mon;
      const label = `${renderMonTypeIcon(monSlug, rootPrefix, 22)}${escapeHtml(name)}<span class="blood-picker-count">${total}体・${items.length}血統</span>`;
      if (context.eligibleMonSlugs.has(monSlug)) {
        addLink(context, `monsters/${monSlug}/index.html`);
        head = `\n${indent}  <h3 class="blood-picker-head"><a href="${toMonsters}${monSlug}/">${label}</a></h3>`;
      } else {
        head = `\n${indent}  <h3 class="blood-picker-head">${label}</h3>`;
      }
    }
    return `
${indent}<div class="blood-picker-group">${head}
${indent}  <ul class="blood-picker-grid">
${items.map(item => renderItem(item, `${indent}    `)).join('\n')}
${indent}  </ul>
${indent}</div>`;
  }).join('');
  return `${indent}<div class="blood-picker${monSlugs.length > 1 ? ' blood-picker--all' : ''}">${blocks}
${indent}</div>`;
}

// meta description。運営者の文があれば最初の本文から、無ければ所属の数字から作る。
function monTypeDescription(monType, context) {
  const firstItem = monType.sections.length
    ? monType.sections[0].items.find(item => item && String(item.body || '').trim())
    : null;
  if (firstItem) return descriptionFrom(firstItem.body);
  const items = bloodsByMonType(context).get(monType.slug) || [];
  const count = items.reduce((sum, item) => sum + item.members.length, 0);
  return descriptionFrom(`${monType.name}のモンスター${count}体を、${items.map(item => item.blood).join('・')}の${items.length}血統に分けて一覧にしています。`
    + '血統ごとの体数と技の数、オーラ別の体数、最近追加されたモンスターも載せています。');
}

// 「運営者のひとこと」（taxonomy.json。CMSの mon_types シートから公開で書き出す）。文はそのまま出す。
function renderMonTypeNote(monType) {
  if (!monType.sections.length) return '';
  const date = monTypeUpdatedAt(monType);
  const dateLine = date
    ? `\n    <p class="mon-type-note-date">最終更新：<time datetime="${date}">${Number(date.slice(0, 4))}年${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日</time></p>`
    : '';
  const body = monType.sections.map(section => `
    <h3 class="mon-type-note-heading">${escapeHtml(section.heading)}</h3>
${section.items.map(item => `${item.subheading ? `    <h4>${escapeHtml(item.subheading)}</h4>\n` : ''}    <p>${escapeHtml(item.body)}</p>`).join('\n')}`).join('');
  return `
  <section class="section mon-type-note">
    <h2 class="section-title">運営者のひとこと</h2>${dateLine}${body}
  </section>`;
}

function monTypeUpdatedAt(monType) {
  const value = monType.entry ? String(monType.entry.updatedAt || '') : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

// 掲載するアシストカード（taxonomy.json の cardGroups。どのカードを載せるかはCMSで運営者が選ぶ）。
// 見た目はトップ・リセマラのピックアップと同じ横長カード（renderPickupCardSummary）
function renderMonTypeCards(monType, context) {
  if (!monType.cardGroups.length) return '';
  const cardById = new Map(context.publicAssistCards.map(card => [card.cardId, card]));
  const groups = monType.cardGroups.map(group => `
    <h3 class="mon-type-card-group-title">${escapeHtml(group.heading)}</h3>
    <div class="card-grid wide-grid">
${group.cardIds.map(cardId => {
    addLink(context, `cards/${cardId}.html`);
    return renderPickupCardSummary(cardById.get(cardId), MON_TYPE_ROOT_PREFIX);
  }).join('\n')}
    </div>`).join('');
  return `
  <section class="section mon-type-cards">
    <h2 class="section-title">${escapeHtml(monType.name)}のアシストカード</h2>${groups}
  </section>`;
}

// モン類ページ冒頭の概要。数字は表で出し、同じ文型に数字を差し込む定型文は作らない。
const MON_TYPE_RECENT_COUNT = 5;
// オーラ別の表の列順。ゲームの絞り込み画面と同じ並び
const AURA_ORDER = ['赤', '青', '黄', '緑', '白', '黒'];

function renderMonTypeOverview(monType, monsters, context) {
  const items = bloodsByMonType(context).get(monType.slug) || [];
  const bloodRows = items.map(item => {
    const nameCell = `<a href="#blood-${escapeHtml(item.slug)}">${escapeHtml(item.blood)}</a>`;
    let pageCell = '—';
    if (item.bloodPage) {
      addLink(context, `monsters/${item.monSlug}/${item.slug}/index.html`);
      pageCell = `<a href="${escapeHtml(item.slug)}/">${escapeHtml(item.blood)}種の技一覧</a>`;
    }
    return `        <tr><td>${nameCell}</td><td class="num">${item.members.length}体</td><td class="num">${item.bloodPage ? `${countBloodSkills(item.bloodPage).common}技` : '未登録'}</td><td class="num">${item.bloodPage ? `${countBloodSkills(item.bloodPage).unique}技` : '未登録'}</td><td>${pageCell}</td></tr>`;
  }).join('\n');
  const auraOf = monster => {
    const runtime = context.runtimeById.get(monster.id);
    return runtime && runtime.aura ? runtime.aura : monster.aura;
  };
  const auras = AURA_ORDER.concat([...new Set(monsters.map(auraOf))].filter(aura => !AURA_ORDER.includes(aura)).sort());
  const isLimited = monster => {
    const runtime = context.runtimeById.get(monster.id);
    return runtime ? !!runtime.limited : !!monster.limited;
  };
  // 1行＝1血統（BLOOD_ORDER）、最後に合計。0体のマスは薄く出す
  const auraCells = list => auras.map(aura => {
    const count = list.filter(monster => auraOf(monster) === aura).length;
    return `<td class="aura-col aura-col-${AURA_ICON_SLUG[aura] || 'other'}${count ? '' : ' is-zero'}">${count}</td>`;
  }).join('') + `<td class="limited-col${list.some(isLimited) ? '' : ' is-zero'}">${list.filter(isLimited).length}</td>`;
  const auraRows = items.map(item => `          <tr><th scope="row"><a href="#blood-${escapeHtml(item.slug)}">${escapeHtml(item.blood)}</a></th>${auraCells(item.members)}</tr>`).join('\n');
  // 最近サイトに追加された順（monsters-data.js の末尾ほど新しい）。実装日があれば添える
  const recent = [...monsters]
    .sort((a, b) => b.arrayIndex - a.arrayIndex)
    .slice(0, MON_TYPE_RECENT_COUNT)
    .map(monster => {
      addLink(context, monster.url.replace(/^\//, ''));
      const released = releasedAtKey((context.editorialById.get(monster.id) || {}).releasedAt);
      const date = released ? `・実装 ${escapeHtml(released.replace(/-01$/, '').replace(/-/g, '/'))}` : '';
      return `      <li><a href="${escapeHtml(monster.bloodSlug)}/${escapeHtml(monster.id)}.html">${escapeHtml(monster.name)}</a><span class="mon-type-recent-meta">（${escapeHtml(monster.blood)}種・${escapeHtml(auraOf(monster))}${date}）</span></li>`;
    }).join('\n');
  return `
  <section class="section">
    <h2 class="section-title">${escapeHtml(monType.name)}の血統から探す</h2>
    <p class="blood-picker-lead">${items.every(item => item.bloodPage)
    ? 'アイコンから血統ごとの技一覧へ移動できます。'
    : '「技」の数が出ている血統は技一覧のページへ、それ以外はこのページの血統別モンスターへ移動します。'}</p>
${renderBloodPicker(context, { where: 'monType', monSlugs: [monType.slug], currentMonSlug: monType.slug, indent: '    ' })}
  </section>

  <section class="section mon-type-overview">
    <h2 class="section-title">${escapeHtml(monType.name)}のデータ</h2>
    <h3>血統ごとの体数と技</h3>
    <div class="mon-type-table-scroll">
      <table class="mon-type-table">
        <thead><tr><th>血統</th><th class="num">体数</th><th class="num">共通技</th><th class="num">専用技</th><th>技一覧</th></tr></thead>
        <tbody>
${bloodRows}
        </tbody>
      </table>
    </div>
    <h3>オーラ別の体数</h3>
    <div class="mon-type-table-scroll">
      <table class="mon-type-table mon-type-aura-table">
        <thead><tr><th scope="col">血統</th>${auras.map(aura => `<th scope="col" class="aura-col aura-col-${AURA_ICON_SLUG[aura] || 'other'}">${renderAuraIcon(aura, MON_TYPE_ROOT_PREFIX, 22)}</th>`).join('')}<th scope="col" class="limited-col">限定</th></tr></thead>
        <tbody>
${auraRows}
        </tbody>
        <tfoot><tr><th scope="row">合計</th>${auraCells(monsters)}</tr></tfoot>
      </table>
    </div>
    <h3>最近追加されたモンスター</h3>
    <ul class="mon-type-recent">
${recent}
    </ul>
  </section>`;
}

function renderMonType(monType, context) {
  const monsters = context.monsters
    .filter(monster => monster.monSlug === monType.slug)
    .sort((a, b) => Number(a.id) - Number(b.id));
  const groups = groupMonTypeMonsters(monsters);
  const title = `${monType.name}のモンスター一覧（${monsters.length}体・${groups.length}血統）| LINEモンスターファーム徹底攻略`;
  const description = monTypeDescription(monType, context);
  const canonical = `${SITE_URL}/monsters/${monType.slug}/`;
  const breadcrumbTop = rootLink(context, 'index.html', 'トップ', MON_TYPE_ROOT_PREFIX);
  const breadcrumbMonsters = rootLink(context, 'monsters.html', 'モンスター一覧', MON_TYPE_ROOT_PREFIX);
  const navMonsters = navLink(context, 'monsters.html', 'モンスター一覧', MON_TYPE_ROOT_PREFIX);
  const navAssist = navLink(context, 'assist.html', 'アシストカード一覧', MON_TYPE_ROOT_PREFIX);
  const navGacha = navLink(context, 'gacha/', '開催中ガチャ一覧', MON_TYPE_ROOT_PREFIX);
  const footerLinks = siteFooterLinks(context, MON_TYPE_ROOT_PREFIX);
  const editorialSections = renderMonTypeNote(monType) + renderMonTypeCards(monType, context);
  const bloodGroups = groups.map(group => {
    const editorialMembers = group.members.filter(monster => hasMonTypeExcerpt(monster, context));
    const compactMembers = group.members.filter(monster => !hasMonTypeExcerpt(monster, context));
    const editorialGrid = editorialMembers.length
      ? `
    <div class="card-grid mon-type-grid wide-grid">
${editorialMembers.map(monster => renderMonTypeCard(monster, context)).join('\n')}
    </div>`
      : '';
    const compactGrid = compactMembers.length
      ? `
    <div class="mon-card-grid mon-type-grid">
${compactMembers.map(monster => renderMonTypeCard(monster, context)).join('\n')}
    </div>`
      : '';
    // 血統見出しは常にテキストのまま。血統ページがある血統だけ、見出しの下へ技一覧ボタンを置く。
    // 見出し自体をリンクにすると、体数の表示とリンク先（技一覧）が食い違って読める。
    // ボタンはモンスター詳細の血統導線と同じ menu-grid + menu-link を使う。
    // 見出しの横に並べると、SPで血統名とボタンが不格好に折り返すため、必ず下の行へ置く。
    const bloodPage = context.bloodPageByBlood.get(group.blood);
    const heading = `${escapeHtml(group.blood)}（${group.members.length}体）`;
    let skillNav = '';
    if (bloodPage) {
      addLink(context, `monsters/${bloodPage.monSlug}/${bloodPage.slug}/index.html`);
      skillNav = `
      <div class="menu-grid mon-type-blood-skill-nav">
        <a class="menu-link menu-link--go" href="${escapeHtml(bloodPage.slug)}/">${renderBloodLinkIcon(context, bloodPage.slug, MON_TYPE_ROOT_PREFIX)}<span>${escapeHtml(group.blood)}種の技一覧<span class="nowrap">（${formatBloodSkillCount(bloodPage)}）</span></span></a>
      </div>`;
    }
    return `
    <div class="mon-type-blood-group" id="blood-${escapeHtml(group.members[0].bloodSlug)}">
      <h3 class="mon-type-blood-title">${heading}</h3>${skillNav}${editorialGrid}${compactGrid}
    </div>`;
  }).join('');
  const otherMonTypes = context.eligibleMonTypes.filter(other => other.slug !== monType.slug);
  const otherLinks = otherMonTypes.map(other => {
    addLink(context, `monsters/${other.slug}/index.html`);
    const count = context.monsters.filter(monster => monster.monSlug === other.slug).length;
    return `      <a class="menu-link menu-link--go" href="../${escapeHtml(other.slug)}/"><span class="icon">${renderMonTypeIcon(other.slug, MON_TYPE_ROOT_PREFIX, 28)}</span> ${escapeHtml(other.name)}（${count}体）</a>`;
  }).join('\n');

  return `<!-- このファイルは build.js が自動生成しています。直接編集しないでください。 -->
<!-- 元データ: src/data/monsters-editorial.json / src/data/monster-ids.json -->
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  ${GTM_TAG}
  <link rel="icon" href="${MON_TYPE_ROOT_PREFIX}favicon.ico" sizes="any">
  <link rel="icon" type="image/png" href="${MON_TYPE_ROOT_PREFIX}img/site/favicon.png">
  <link rel="apple-touch-icon" href="${MON_TYPE_ROOT_PREFIX}img/site/apple-touch-icon.png">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${canonical}">
  <script type="application/ld+json">${monTypeBreadcrumbJson(monType)}</script>
  <link rel="stylesheet" href="${MON_TYPE_ROOT_PREFIX}style.css">
  <link rel="stylesheet" href="${MON_TYPE_ROOT_PREFIX}monster-type.css">
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7841397391542171" crossorigin="anonymous"></script>
</head>
<body class="mon-type-page">

<header>
  <div class="header-inner">
    <a href="${MON_TYPE_ROOT_PREFIX}index.html" class="logo"><img src="${MON_TYPE_ROOT_PREFIX}img/site/logo.png" alt="LINEモンスターファーム徹底攻略" width="260" height="125"></a>
    <nav>
      ${navMonsters}
      ${navAssist}
      ${navGacha}
    </nav>
  </div>
</header>

<main class="container">
  <p class="page-breadcrumb">${breadcrumbTop} &gt; ${breadcrumbMonsters} &gt; ${escapeHtml(monType.name)}</p>
  <h1 class="page-title mon-type-page-title">${renderMonTypeIcon(monType.slug, MON_TYPE_ROOT_PREFIX, 40, '', 'mon-type-title-icon')}${escapeHtml(monType.name)}のモンスター</h1>
${renderMonTypeOverview(monType, monsters, context)}
${editorialSections}

  <section class="section">
    <h2 class="section-title">血統別モンスター</h2>${bloodGroups}
  </section>

  <section class="section">
    <h2 class="section-title">他のモン類</h2>
    <div class="menu-grid">
${otherLinks}
    </div>
  </section>
</main>

<footer>
  &copy; 2026 LINEモンスターファーム徹底攻略 ／ 非公式ファンサイト
  ／ ${footerLinks}
</footer>

</body>
</html>
`;
}

// 技DBの検査。正はこの関数に一本化し、scripts/verify.js は export を参照する。
// 技も技能力も、ゲーム側の更新で内容が変わる。上書きすると戻せないので、同名は
// バージョンとして積み、表示は最新版だけにする。IDはバージョングループ共通で固定なので
// （skillId は血統ページのアンカー、abilityId は技側からの参照キー）、版が上がってもURLと参照は動かない。
const skillVersionKey = skill => `${skill.blood}|${skill.name}`;
const abilityVersionKey = ability => String(ability.name);
const versionOf = row => (Number.isInteger(row.version) ? row.version : 1);

// グループごとに最大 version の1件だけを返す。元の並び順は保つ。
function selectCurrentVersions(rows, keyOf) {
  const best = new Map();
  for (const row of rows || []) {
    const key = keyOf(row);
    const known = best.get(key);
    if (!known || versionOf(row) > versionOf(known)) best.set(key, row);
  }
  const current = new Set(best.values());
  return (rows || []).filter(row => current.has(row));
}

// 技能力テキストの [霊魂] ［火傷Lv1＜20秒＞］ 【シールド】 から中身を取り出す。
function extractBracketTokens(text) {
  return (String(text || '').match(/[[［【]([^\][］】]*)[\]］】]/g) || [])
    .map(token => token.replace(/^[[［【]|[\]］】]$/g, ''));
}

// 「火傷Lv1＜20秒＞」→「火傷」。レベル・持続時間・空白を落として名前だけにする。
function normalizeBuffToken(token) {
  return String(token || '')
    .replace(/[＜<][^＞>]*[＞>]/g, '')
    .replace(/\s+/g, '')
    .replace(/Lv\s*\d+$/i, '')
    .trim();
}

// 「祝：霊魂Lv8」→「霊魂」。接頭辞（祝：疫：）と末尾のLvを落とす。
function normalizeAbilityNameForBuff(name) {
  return normalizeBuffToken(String(name || '').replace(/^[^：:]*[：:]/, ''));
}

// 技能力に対応するバフ・デバフを、テキストの完全一致だけで拾う。
// 素の部分一致は取らない（「混乱」「衰弱」のような一般語や条件タグで誤爆するため）。
// 返り値の unknown は「角括弧にあるがバフDBにも既知の非バフ語にも無い」= 登録漏れの候補。
function detectBuffs(ability, buffByName) {
  const found = [];
  const unknown = [];
  const push = name => {
    const buff = buffByName.get(name);
    if (buff && !found.includes(buff.buffId)) found.push(buff.buffId);
  };
  for (const token of extractBracketTokens(ability.description)) {
    const name = normalizeBuffToken(token);
    if (!name) continue;
    if (buffByName.has(name)) push(name);
    // 数字入りの角括弧は [最大40%] [1回] のような数値注記でバフ名ではない
    else if (!NON_BUFF_TOKENS.includes(name) && !/[0-9０-９%％]/.test(name) && !unknown.includes(name)) {
      unknown.push(name);
    }
  }
  const fromName = normalizeAbilityNameForBuff(ability.name);
  if (buffByName.has(fromName)) push(fromName);
  // 表示順はバフDBの並び（ゲーム内ヘルプの順）にそろえる
  found.sort((a, b) => a.localeCompare(b));
  return { buffs: found, unknown };
}

// バージョングループの検査。版は1から連番で、隣り合う版で中身が同じなら
// 意味のないバージョンなので止める（更新でないなら、その行を書き換えるのが正しい）。
function checkVersionGroups(groups, errors, file, labelOf, bodyOf) {
  for (const [id, rows] of groups) {
    const sorted = [...rows].sort((a, b) => versionOf(a) - versionOf(b));
    const label = labelOf(sorted[sorted.length - 1]) || id;
    sorted.forEach((row, index) => {
      if (versionOf(row) !== index + 1) {
        errors.push(`${file} ${label}: version が1からの連番になっていません（${sorted.map(versionOf).join(', ')}）`);
      }
      if (index > 0 && bodyOf(row) === bodyOf(sorted[index - 1])) {
        errors.push(`${file} ${label}: v${versionOf(sorted[index - 1])} と v${versionOf(row)} の内容が同じです。更新でないなら版を足さずその行を直してください`);
      }
    });
  }
}

function validateSkillData(skillDb, abilityDb, idsJson, buffDb) {
  const errors = [];
  const skills = skillDb && Array.isArray(skillDb.skills) ? skillDb.skills : null;
  const abilities = abilityDb && Array.isArray(abilityDb.abilities) ? abilityDb.abilities : null;
  if (skillDb && skills === null) errors.push('monster-skills.json: skills 配列がありません');
  if (abilityDb && abilities === null) errors.push('skill-abilities.json: abilities 配列がありません');
  if (errors.length) throw new Error(errors.join('\n'));
  const buffs = buffDb && Array.isArray(buffDb.buffs) ? buffDb.buffs : null;
  if (buffDb && buffs === null) errors.push('skill-buffs.json: buffs 配列がありません');
  if (errors.length) throw new Error(errors.join('\n'));
  if (!skills && !abilities) return { skills: [], abilities: [], buffs: [], currentSkills: [], currentAbilities: [] };
  const skillList = skills || [];
  const abilityList = abilities || [];
  const buffList = buffs || [];

  // ---------------------------------------------------------------- バフ・デバフ
  const buffIds = new Set();
  const buffNames = new Set();
  buffList.forEach((buff, index) => {
    const where = `skill-buffs.json[${index}]`;
    const id = String(buff.buffId || '');
    if (!/^bf-\d{4}$/.test(id)) errors.push(`${where}: buffId が bf-#### ではありません: ${id}`);
    else if (buffIds.has(id)) errors.push(`${where}: buffId が重複しています: ${id}`);
    else buffIds.add(id);
    const name = String(buff.name || '').trim();
    if (!name) errors.push(`${where} ${id}: name が空です`);
    else if (buffNames.has(name)) errors.push(`${where}: バフ名が重複しています: ${name}`);
    else buffNames.add(name);
    if (!SKILL_BUFF_KINDS.includes(buff.kind)) {
      errors.push(`${where} ${name || id}: kind は ${SKILL_BUFF_KINDS.join('/')} です: ${buff.kind}`);
    }
    if (!String(buff.description || '').trim()) errors.push(`${where} ${name || id}: description が空です`);
  });

  // ---------------------------------------------------------------- 技能力
  // 一意キーは abilityId + version。同名は同じ abilityId を共有し、版だけが増えていく。
  const abilityIds = new Set();
  const abilityIdByName = new Map();
  const abilityNameById = new Map();
  const abilityVersions = new Map();
  abilityList.forEach((ability, index) => {
    const where = `skill-abilities.json[${index}]`;
    const id = String(ability.abilityId || '');
    const name = String(ability.name || '').trim();
    const version = ability.version;
    if (!/^sab-\d{4}$/.test(id)) errors.push(`${where}: abilityId が sab-#### ではありません: ${id}`);
    if (!name) errors.push(`${where} ${id}: name が空です`);
    if (!String(ability.description || '').trim()) errors.push(`${where} ${id}: description が空です`);
    if (!Number.isInteger(version) || version < 1) {
      errors.push(`${where} ${name || id}: version は1以上の整数です: ${version}`);
    }
    if (ability.level !== null && !Number.isInteger(ability.level)) {
      errors.push(`${where} ${id}: level は整数か null です: ${ability.level}`);
    }
    const idVersion = `${id}|${version}`;
    if (abilityIds.has(idVersion)) errors.push(`${where}: 同じ abilityId に同じ version が2件あります: ${id} v${version}`);
    else abilityIds.add(idVersion);
    // 名前とIDは1対1。片方だけ変えるとバージョングループが割れる。
    if (name) {
      const knownId = abilityIdByName.get(name);
      if (knownId === undefined) abilityIdByName.set(name, id);
      else if (knownId !== id) errors.push(`${where} ${name}: 同じ名前に abilityId が2つあります（${knownId} と ${id}）。同名はバージョン違いとして同じIDを共有します`);
      const knownName = abilityNameById.get(id);
      if (knownName === undefined) abilityNameById.set(id, name);
      else if (knownName !== name) errors.push(`${where} ${id}: 同じ abilityId に名前が2つあります（${knownName} と ${name}）`);
    }
    if (!abilityVersions.has(id)) abilityVersions.set(id, []);
    abilityVersions.get(id).push(ability);
    if (Array.isArray(ability.buffs)) {
      const seen = new Set();
      for (const buffId of ability.buffs) {
        if (!buffIds.has(String(buffId))) errors.push(`${where} ${name || id}: 存在しないバフID: ${buffId}`);
        if (seen.has(String(buffId))) errors.push(`${where} ${name || id}: 同じバフが2回あります: ${buffId}`);
        seen.add(String(buffId));
      }
    } else if (ability.buffs !== undefined) {
      errors.push(`${where} ${name || id}: buffs は配列です`);
    }
  });
  checkVersionGroups(abilityVersions, errors, 'skill-abilities.json', ability => ability.name, ability => ability.description);

  const bloodOrder = new Set(idsJson.bloodOrder);
  const monsterById = new Map(idsJson.monsters.map(monster => [monster.id, monster]));
  const skillIds = new Set();
  const skillIdByKey = new Map();
  const skillKeyById = new Map();
  const skillVersions = new Map();
  const commonSlots = new Map();

  const checkOwners = (value, where, blood) => {
    if (!Array.isArray(value)) {
      errors.push(`${where}: owners は配列です`);
      return;
    }
    for (const id of value) {
      const monster = monsterById.get(String(id));
      if (!monster) errors.push(`${where}: owners に存在しないモンスターID: ${id}`);
      else if (monster.blood !== blood) {
        errors.push(`${where}: owners の ${id} ${monster.name} は ${monster.blood}種で、技の血統 ${blood} と一致しません`);
      }
    }
  };

  // 技登録の解放元は「どのモンスターを★いくつまで上げると登録できるか」の組。
  const checkUnlockedBy = (value, where) => {
    if (!Array.isArray(value)) {
      errors.push(`${where}: unlockedBy は配列です`);
      return;
    }
    for (const entry of value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        errors.push(`${where}: unlockedBy は { monsterId, rarity } の配列です: ${JSON.stringify(entry)}`);
        continue;
      }
      if (!monsterById.has(String(entry.monsterId))) {
        errors.push(`${where}: unlockedBy に存在しないモンスターID: ${entry.monsterId}`);
      }
      if (!Number.isInteger(entry.rarity) || entry.rarity < SKILL_RARITY_MIN || entry.rarity > SKILL_RARITY_MAX) {
        errors.push(`${where}: unlockedBy の rarity は★${SKILL_RARITY_MIN}〜${SKILL_RARITY_MAX}の整数です: ${entry.rarity}`);
      }
    }
  };

  // 共通枠の重複や表示は最新版だけで判定する。旧版は必ず同じ枠に居るため。
  const currentSkills = selectCurrentVersions(skillList, skillVersionKey);
  const currentSkillSet = new Set(currentSkills);
  skillList.forEach((skill, index) => {
    const id = String(skill.skillId || '');
    const where = `monster-skills.json[${index}] ${skill.name || id} v${skill.version}`;
    const version = skill.version;
    if (!/^sk-\d{4}$/.test(id)) errors.push(`${where}: skillId が sk-#### ではありません: ${id}`);
    if (!Number.isInteger(version) || version < 1) {
      errors.push(`${where}: version は1以上の整数です: ${version}`);
    }
    const idVersion = `${id}|${version}`;
    if (skillIds.has(idVersion)) errors.push(`${where}: 同じ skillId に同じ version が2件あります: ${id} v${version}`);
    else skillIds.add(idVersion);
    if (!String(skill.name || '').trim()) errors.push(`${where}: name が空です`);
    // 血統＋技名とIDは1対1。片方だけ変えるとバージョングループが割れる。
    if (String(skill.name || '').trim()) {
      const key = skillVersionKey(skill);
      const knownId = skillIdByKey.get(key);
      if (knownId === undefined) skillIdByKey.set(key, id);
      else if (knownId !== id) errors.push(`${where}: 同じ ${key} に skillId が2つあります（${knownId} と ${id}）。同名はバージョン違いとして同じIDを共有します`);
      const knownKey = skillKeyById.get(id);
      if (knownKey === undefined) skillKeyById.set(id, key);
      else if (knownKey !== key) errors.push(`${where}: 同じ skillId が別の技を指しています（${knownKey} と ${key}）`);
    }
    if (!skillVersions.has(id)) skillVersions.set(id, []);
    skillVersions.get(id).push(skill);
    if (!bloodOrder.has(skill.blood)) errors.push(`${where}: blood が未知です: ${skill.blood}`);
    if (!SKILL_RANGES.includes(skill.range)) errors.push(`${where}: range は ${SKILL_RANGES.join('/')} です: ${skill.range}`);
    if (!SKILL_RANKS.includes(skill.rank)) errors.push(`${where}: rank は1〜6の整数です: ${skill.rank}`);
    if (skill.moveTo !== null && !SKILL_RANGES.includes(skill.moveTo)) {
      errors.push(`${where}: moveTo は ${SKILL_RANGES.join('/')} か null です: ${skill.moveTo}`);
    }
    if (skill.moveTo === skill.range) errors.push(`${where}: moveTo が range と同じです。移動しない技は null にします`);
    if (!SKILL_AURAS.includes(skill.aura)) errors.push(`${where}: aura は ${SKILL_AURAS.join('/')} です: ${skill.aura}`);
    if (!String(skill.skillType || '').trim()) errors.push(`${where}: skillType が空です`);
    if (!Number.isInteger(skill.guts) || skill.guts < 0) errors.push(`${where}: guts は0以上の整数です: ${skill.guts}`);
    if (skill.icon !== undefined && skill.icon !== null) {
      errors.push(`${where}: icon は null です。技アイコンは ${SKILL_ICON_DIR}/<skillId>.png の有無で決まります: ${skill.icon}`);
    }
    for (const field of ['damage', 'accuracy', 'gutsDown', 'critical']) {
      const value = skill[field];
      if (value !== null && !SKILL_GRADE_PATTERN.test(String(value))) {
        errors.push(`${where}: ${field} は SS〜G の評価か null です: ${value}`);
      }
    }
    // 技能力は { abilityId, unlock } の組。同じ能力名でも解放条件は技ごとに違うため、
    // 条件は能力そのものではなく「技×能力」の線に持たせる。
    if (!Array.isArray(skill.abilities)) {
      errors.push(`${where}: abilities は配列です`);
    } else {
      const seen = new Set();
      for (const link of skill.abilities) {
        if (!link || typeof link !== 'object' || Array.isArray(link)) {
          errors.push(`${where}: abilities は { abilityId, unlock } の配列です: ${JSON.stringify(link)}`);
          continue;
        }
        const abilityId = String(link.abilityId);
        if (!abilityNameById.has(abilityId)) errors.push(`${where}: abilities に未解決の能力ID: ${abilityId}`);
        if (seen.has(abilityId)) errors.push(`${where}: 同じ技に同じ能力が2回あります: ${abilityId}`);
        seen.add(abilityId);
        if (link.unlock === undefined) {
          errors.push(`${where}: abilities の unlock は条件が無ければ null にします: ${abilityId}`);
        } else if (link.unlock !== null) {
          const unlock = link.unlock;
          if (!monsterById.has(String(unlock.monsterId))) {
            errors.push(`${where}: 技能力${abilityId}の解放条件に存在しないモンスターID: ${unlock.monsterId}`);
          }
          if (!Number.isInteger(unlock.level) || unlock.level < SKILL_RARITY_MIN || unlock.level > SKILL_RARITY_MAX) {
            errors.push(`${where}: 技能力${abilityId}の解放レベルは★${SKILL_RARITY_MIN}〜${SKILL_RARITY_MAX}の整数です: ${unlock.level}`);
          }
        }
      }
    }
    if (typeof skill.unique !== 'boolean') errors.push(`${where}: unique は真偽値です: ${skill.unique}`);
    checkOwners(skill.owners, where, skill.blood);
    checkUnlockedBy(skill.unlockedBy, where);
    if (Array.isArray(skill.owners)) {
      if (skill.unique === true && skill.owners.length === 0) {
        errors.push(`${where}: 固有技は owners を1件以上必要とします`);
      }
      if (skill.unique === false && skill.owners.length > 0) {
        errors.push(`${where}: 血統共通技の owners は空配列です`);
      }
    }
    if (skill.unique === false && currentSkillSet.has(skill)) {
      const slot = `${skill.blood}|${skill.range}|${skill.rank}`;
      if (commonSlots.has(slot)) {
        errors.push(`${where}: ${skill.blood}種 ${skill.range}距離ランク${skill.rank} に共通技が2件あります（${commonSlots.get(slot)} と重複）`);
      } else {
        commonSlots.set(slot, skill.name || id);
      }
    }
  });

  const skillBody = skill => JSON.stringify([
    skill.range, skill.rank, skill.moveTo, skill.aura, skill.skillType, skill.guts,
    skill.damage, skill.accuracy, skill.gutsDown, skill.critical, skill.note,
    (skill.abilities || []).map(link => [link.abilityId, link.unlock]),
    skill.unique, skill.owners, skill.unlockedBy,
  ]);
  checkVersionGroups(skillVersions, errors, 'monster-skills.json', skill => `${skill.blood}種 ${skill.name}`, skillBody);

  if (errors.length) throw new Error(errors.join('\n'));
  return {
    skills: skillList,
    abilities: abilityList,
    buffs: buffList,
    currentSkills,
    currentAbilities: selectCurrentVersions(abilityList, abilityVersionKey),
  };
}

// 血統ページの技数。共通技と専用技（unique）を分けて数える
function countBloodSkills(bloodPage) {
  const unique = bloodPage.skills.filter(skill => skill.unique).length;
  return { common: bloodPage.skills.length - unique, unique };
}

// 技一覧ボタン・見出し用の「共通N技・専用M技」。専用技が無い血統は「共通N技」だけ
function formatBloodSkillCount(bloodPage) {
  const { common, unique } = countBloodSkills(bloodPage);
  return unique ? `共通${common}技・専用${unique}技` : `共通${common}技`;
}

// 技データが1件でもある血統だけページを生成する。
function gateBloods(inputs) {
  // 血統ページに載せるのは各技の最新版だけ。旧版はロールバック用にDBへ残るが表示しない。
  const skills = selectCurrentVersions(
    inputs.skillsJson && Array.isArray(inputs.skillsJson.skills) ? inputs.skillsJson.skills : [],
    skillVersionKey
  );
  const byBlood = new Map();
  for (const skill of skills) {
    if (!byBlood.has(skill.blood)) byBlood.set(skill.blood, []);
    byBlood.get(skill.blood).push(skill);
  }
  const bloodSlug = inputs.idsJson.bloodSlug;
  return inputs.idsJson.bloodOrder
    .filter(blood => byBlood.has(blood))
    .map(blood => {
      const members = inputs.monsters
        .filter(monster => monster.blood === blood)
        .sort((a, b) => Number(a.id) - Number(b.id));
      const reasons = [];
      if (!bloodSlug[blood]) reasons.push('monster-ids.json に bloodSlug がありません');
      if (!members.length) reasons.push('所属モンスターが0体です');
      return {
        blood,
        slug: bloodSlug[blood],
        mon: members.length ? members[0].mon : '',
        monSlug: members.length ? members[0].monSlug : '',
        members,
        skills: byBlood.get(blood),
        reasons,
        eligible: reasons.length === 0,
      };
    });
}

function renderSkillAbilityText(text) {
  return escapeHtml(String(text || '')).replace(/\r?\n/g, '<br>');
}

// 技の表示順。血統共通技を先に、固有技を後に置く。
function sortSkillsInCell(skills) {
  return [...skills].sort((a, b) => {
    if (a.unique !== b.unique) return a.unique ? 1 : -1;
    const orderA = Number.isInteger(a.sortOrder) ? a.sortOrder : Number.MAX_SAFE_INTEGER;
    const orderB = Number.isInteger(b.sortOrder) ? b.sortOrder : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return String(a.skillId).localeCompare(String(b.skillId));
  });
}

// 技の使用者・解放元の名前。準備中の体も名前だけは出す（リンクは付けない）。
function monsterNameOf(context, id) {
  const monster = context.monsterById.get(String(id))
    || (context.hiddenMonsterById && context.hiddenMonsterById.get(String(id)));
  return monster ? monster.name : '';
}

// 技アイコン。無い技は何も出さない（枠も置かない）。隣に技名があるので alt は空にする。
// 生成ページはどれも ROOT_PREFIX（3階層下）にある。
function renderSkillIcon(skill, context, className = 'skill-icon') {
  const icon = context.skillIcons && context.skillIcons.get(String(skill.skillId));
  if (!icon) return '';
  return `<img class="${className}" src="${ROOT_PREFIX}${SKILL_ICON_DIR}/${escapeHtml(skill.skillId)}.png" width="${icon.width}" height="${icon.height}" alt="" loading="lazy" decoding="async">`;
}

// 技チップ。移動先は表に出さず、詳細だけで扱う。
function renderSkillChip(skill, context) {
  const ownerNames = (skill.owners || [])
    .map(id => monsterNameOf(context, id))
    .filter(Boolean);
  const uniqueLabel = skill.unique
    ? `<span class="skill-chip-unique">固有${ownerNames.length ? `：${escapeHtml(ownerNames.join('、'))}` : ''}</span>`
    : '';
  const tone = SKILL_TYPE_TONE[skill.skillType];
  const toneClass = tone ? ` skill-chip--${tone}` : '';
  const icon = renderSkillIcon(skill, context);
  // アイコンがある技だけ、オーラと技名を1つにまとめてアイコンの横へ並べる。
  // 無い技は従来のマークアップのまま（見た目を変えない）。
  if (icon) {
    return `            <button type="button" class="skill-chip${toneClass} skill-chip--has-icon" data-skill="${escapeHtml(skill.skillId)}" aria-controls="${escapeHtml(skill.skillId)}" aria-expanded="false">
              ${icon}
              <span class="skill-chip-title"><span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span><span class="skill-chip-name">${escapeHtml(skill.name)}</span></span>
              <span class="skill-chip-meta">${escapeHtml(skill.skillType)}／ガッツ${skill.guts}</span>${uniqueLabel ? `
              ${uniqueLabel}` : ''}
            </button>`;
  }
  return `            <button type="button" class="skill-chip${toneClass}" data-skill="${escapeHtml(skill.skillId)}" aria-controls="${escapeHtml(skill.skillId)}" aria-expanded="false">
              <span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span>
              <span class="skill-chip-name">${escapeHtml(skill.name)}</span>
              <span class="skill-chip-meta">${escapeHtml(skill.skillType)}／ガッツ${skill.guts}</span>${uniqueLabel ? `
              ${uniqueLabel}` : ''}
            </button>`;
}

function renderSkillDetailRow(skill, context, abilityById, columnCount) {
  const monsterLink = id => {
    const monster = context.monsterById.get(String(id));
    const hidden = context.hiddenMonsterById && context.hiddenMonsterById.get(String(id));
    // 準備中の体は詳細ページが無いので名前だけ出す
    if (!monster) return hidden ? escapeHtml(hidden.name) : '';
    const target = monster.url.replace(/^\//, '');
    addLink(context, target);
    return `<a href="${ROOT_PREFIX}${escapeHtml(target)}">${escapeHtml(monster.name)}</a>`;
  };
  const grade = value => (value === null || value === undefined ? '—' : escapeHtml(value));
  // 見出し列の色は技種に合わせる（ちから＝黄・かしこさ＝緑）
  const tone = SKILL_TYPE_TONE[skill.skillType];
  const detailTone = tone ? ` skill-detail-table--${tone}` : '';
  // 左2列＝技そのものの条件、右2列＝性能。ゲーム内の並びに合わせる。
  const pairs = [
    ['技種', escapeHtml(skill.skillType), 'ダメージ', grade(skill.damage)],
    ['発動間合い', `${escapeHtml(skill.range)}距離`, '命中率', grade(skill.accuracy)],
    ['移動先', skill.moveTo ? `${escapeHtml(skill.range)}→${escapeHtml(skill.moveTo)}` : '移動なし', 'ガッツダウン', grade(skill.gutsDown)],
    ['消費ガッツ', String(skill.guts), 'クリティカル率', grade(skill.critical)],
  ];
  const wideRows = [];
  if (skill.unique) {
    const owners = (skill.owners || []).map(monsterLink).filter(Boolean).join('、');
    if (owners) wideRows.push(['使用可能モンスター', owners]);
  }
  const unlocks = (skill.unlockedBy || [])
    .map(entry => {
      const link = monsterLink(entry.monsterId);
      return link ? `${link}（★${entry.rarity}以上）` : '';
    })
    .filter(Boolean)
    .join('、');
  // 固有技に技登録は無いので枠ごと出さない。共通技は解放元が未入力でも
  // 枠を出して「なし」と書く（枠が消えると、調査漏れなのか本当に無いのか読めない）。
  if (unlocks) wideRows.push(['技登録の解放元', unlocks]);
  else if (!skill.unique) wideRows.push(['技登録の解放元', 'なし']);

  // バフ・デバフは、それを起こす技能力のカードの中に置く。技単位でまとめると
  // どの能力が付けるものか分からなくなる。見出しは付けない（カードの文脈で読める）。
  const renderBuffs = ability => {
    const items = (ability.buffs || [])
      .map(buffId => context.buffById.get(String(buffId)))
      .filter(Boolean)
      .map(buff => {
        const kindClass = buff.kind === 'デバフ' ? 'debuff' : 'buff';
        const note = String(buff.note || '').trim()
          ? `<span class="skill-buff-note">${escapeHtml(buff.note.trim())}</span>`
          : '';
        return `              <p class="skill-buff skill-buff--${kindClass}"><span class="skill-buff-name">${escapeHtml(buff.name)}</span>${renderSkillAbilityText(buff.description)}${note}</p>`;
      });
    return items.length ? `
            <div class="skill-ability-buffs">
${items.join('\n')}
            </div>` : '';
  };
  const abilityCards = (skill.abilities || [])
    .map(link => ({ link, ability: abilityById.get(String(link.abilityId)) }))
    .filter(entry => entry.ability)
    .map(({ link, ability }) => {
      const unlock = link.unlock
        ? `<span class="skill-ability-unlock">${monsterLink(link.unlock.monsterId) || ''}を★${link.unlock.level}以上で解放</span>`
        : '';
      return `          <div class="skill-ability">
            <p class="skill-ability-name">${escapeHtml(ability.name)}${unlock ? `
              ${unlock}` : ''}</p>
            <p class="skill-ability-desc">${renderSkillAbilityText(ability.description)}</p>${renderBuffs(ability)}
          </div>`;
    })
    .join('\n');
  const note = String(skill.note || '').trim()
    ? `
        <p class="skill-detail-note">${escapeHtml(skill.note.trim())}</p>`
    : '';
  return `        <tr class="skill-detail${tone ? ` skill-detail--${tone}` : ''}" id="${escapeHtml(skill.skillId)}" hidden>
          <td colspan="${columnCount}">
            <div class="skill-detail-inner">
            <button type="button" class="skill-detail-close" aria-label="技詳細を閉じる">×</button>
            <div class="skill-detail-anim"><div class="skill-detail-clip">
${skill.unique ? `            <p class="skill-detail-unique">固有技</p>
` : ''}            <h3 class="skill-detail-name">${renderSkillIcon(skill, context, 'skill-icon skill-icon--detail')}<span class="skill-aura skill-aura-${escapeHtml(skill.aura)}" aria-hidden="true"></span>${escapeHtml(skill.name)}<span class="skill-detail-place">${escapeHtml(skill.range)}距離ランク${skill.rank}</span></h3>
            <table class="skill-detail-table${detailTone}">
              <tbody>
${pairs.map(([labelA, valueA, labelB, valueB]) => `                <tr><th>${escapeHtml(labelA)}</th><td>${valueA}</td><th>${escapeHtml(labelB)}</th><td>${valueB}</td></tr>`).join('\n')}
${wideRows.map(([label, value]) => `                <tr class="skill-detail-wide"><th>${escapeHtml(label)}</th><td colspan="3">${value}</td></tr>`).join('\n')}
              </tbody>
            </table>
        <h4 class="skill-detail-subtitle">技能力</h4>
${abilityCards || '          <p class="skill-detail-none">なし</p>'}${note}
            </div></div>
            </div>
          </td>
        </tr>`;
}

// 表に出すランク。その血統の最高ランクより上の行は出さない（技が無い空行が続くだけのため）。
// 途中のランクが空でも行は残す（ランクの並びが飛ぶと読み違える）。
function skillTableRanks(skills) {
  const maxRank = Math.max(0, ...skills.map(skill => skill.rank));
  return SKILL_RANKS.filter(rank => rank <= maxRank);
}

// 行＝ランク1〜6、列＝技を発動できる間合い。技詳細は押した行の直下へ開く。
function renderSkillTable(skills, context, abilityById) {
  const columnCount = SKILL_RANGES.length + 1;
  const cells = new Map();
  for (const skill of skills) {
    const key = `${skill.range}|${skill.rank}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(skill);
  }
  const rows = skillTableRanks(skills).map(rank => {
    const rankSkills = [];
    const columns = SKILL_RANGES.map(range => {
      const inCell = sortSkillsInCell(cells.get(`${range}|${rank}`) || []);
      rankSkills.push(...inCell);
      const rangeClass = ` skill-col-${SKILL_RANGE_TONE[range]}`;
      const uniqueId = `skill-unique-${SKILL_RANGE_TONE[range]}-${rank}`;
      // 未実装の枠は空セル。×を置くと表が読みにくくなる
      if (!inCell.length) {
        return `          <td class="skill-cell skill-cell--empty${rangeClass}"></td>`;
      }
      // 固有技はセル内でたたむ。共通技だけを常に見せ、横幅と縦の見通しを保つ。
      const commonSkills = inCell.filter(skill => !skill.unique);
      const uniqueSkills = inCell.filter(skill => skill.unique);
      const commonHtml = commonSkills.map(skill => renderSkillChip(skill, context)).join('\n');
      const uniqueHtml = uniqueSkills.length
        ? `${commonHtml ? '\n' : ''}            <button type="button" class="skill-unique-toggle" aria-expanded="false" aria-controls="${uniqueId}"><span class="skill-unique-label">固有技を見る</span><span class="skill-unique-count">${uniqueSkills.length}</span></button>
            <div class="skill-unique-wrap" id="${uniqueId}" hidden>
${uniqueSkills.map(skill => renderSkillChip(skill, context)).join('\n')}
            </div>`
        : '';
      return `          <td class="skill-cell${rangeClass}">
${commonHtml}${uniqueHtml}
          </td>`;
    }).join('\n');
    const detailRows = rankSkills
      .map(skill => renderSkillDetailRow(skill, context, abilityById, columnCount))
      .join('\n');
    return `        <tr class="skill-rank-row">
          <th scope="row" class="skill-rank"><span class="skill-rank-label">ランク${rank}</span></th>
${columns}
        </tr>${detailRows ? `\n${detailRows}` : ''}`;
  }).join('\n');
  return `    <p class="skill-matrix-note">技名を押すと詳細がその場で開きます。空欄は未実装の枠です。</p>
    <div class="skill-matrix-scroll">
      <table class="skill-matrix">
        <thead>
          <tr>
            <th scope="col"><span class="skill-visually-hidden">ランク</span></th>
${SKILL_RANGES.map(range => `            <th scope="col" class="skill-range-head skill-range-${SKILL_RANGE_TONE[range]}">${escapeHtml(range)}距離</th>`).join('\n')}
          </tr>
        </thead>
        <tbody>
${rows}
        </tbody>
      </table>
    </div>`;
}

function bloodBreadcrumbJson(bloodGate, hasMonTypePage) {
  const itemListElement = [
    { '@type': 'ListItem', position: 1, name: 'LINEモンスターファーム徹底攻略', item: `${SITE_URL}/` },
    { '@type': 'ListItem', position: 2, name: 'モンスター一覧', item: `${SITE_URL}/monsters.html` },
  ];
  if (hasMonTypePage) {
    itemListElement.push({
      '@type': 'ListItem',
      position: 3,
      name: bloodGate.mon,
      item: `${SITE_URL}/monsters/${bloodGate.monSlug}/`,
    });
  }
  itemListElement.push({
    '@type': 'ListItem',
    position: itemListElement.length + 1,
    name: `${bloodGate.blood}種`,
    item: `${SITE_URL}/monsters/${bloodGate.monSlug}/${bloodGate.slug}/`,
  });
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement,
  });
}

function bloodDescription(bloodGate) {
  return descriptionFrom(
    `${bloodGate.blood}種の技を間合い・ランク別にまとめた一覧表です。`
    + `遠中近零それぞれの技名、消費ガッツ、ダメージや命中率の評価、技能力、`
    + `固有技と技登録の解放元モンスターまで掲載しています。`
  );
}

function renderBloodPage(bloodGate, context, abilityById) {
  const skills = bloodGate.skills;
  const uniqueSkills = skills.filter(skill => skill.unique);
  const bloodTitleIcon = bloodIconOf(context, bloodGate.slug);
  const title = `${bloodGate.blood}種の技一覧（${formatBloodSkillCount(bloodGate)}）と所属モンスター${bloodGate.members.length}体 | LINEモンスターファーム徹底攻略`;
  const description = bloodDescription(bloodGate);
  const canonical = `${SITE_URL}/monsters/${bloodGate.monSlug}/${bloodGate.slug}/`;
  const hasMonTypePage = context.eligibleMonSlugs.has(bloodGate.monSlug);
  const breadcrumbTop = rootLink(context, 'index.html', 'トップ');
  const breadcrumbMonsters = rootLink(context, 'monsters.html', 'モンスター一覧');
  const breadcrumbMonType = hasMonTypePage
    ? (() => {
      addLink(context, `monsters/${bloodGate.monSlug}/index.html`);
      return `<a href="../">${escapeHtml(bloodGate.mon)}</a>`;
    })()
    : escapeHtml(bloodGate.mon);
  const navMonsters = navLink(context, 'monsters.html', 'モンスター一覧');
  const navAssist = navLink(context, 'assist.html', 'アシストカード一覧');
  const navGacha = navLink(context, 'gacha/', '開催中ガチャ一覧');
  const footerLinks = siteFooterLinks(context);

  const memberCards = bloodGate.members.map(monster => {
    addLink(context, monster.url.replace(/^\//, ''));
    const runtime = context.runtimeById.get(monster.id);
    return renderMonCard({
      href: `${monster.id}.html`,
      image: resolveImage(monster.id, context).url,
      name: monster.name,
      aura: runtime ? runtime.aura : monster.aura,
      mon: monster.mon,
      subBlood: monster.subBlood,
      limitedLabel: limitedLabelOf(runtime || monster),
    });
  }).join('\n');

  const uniqueList = uniqueSkills.length
    ? `
  <section class="section">
    <h2 class="section-title">固有技</h2>
    <p class="skill-unique-lead">${escapeHtml(bloodGate.blood)}種のうち、特定のモンスターだけが使える技です。</p>
    <ul class="skill-unique-list">
${uniqueSkills.map(skill => {
    const owners = (skill.owners || [])
      .map(id => monsterNameOf(context, id))
      .filter(Boolean)
      .map(escapeHtml)
      .join('、');
    return `      <li><a href="#${escapeHtml(skill.skillId)}">${escapeHtml(skill.name)}</a>（${escapeHtml(skill.range)}距離ランク${skill.rank}／${owners}）</li>`;
  }).join('\n')}
    </ul>
  </section>`
    : '';

  // 関連ページ：同じモン類の血統を、技の無い血統も含めてアイコンの枠で並べる（今の血統は印だけ）。
  // 技一覧のある血統はそのページへ、無い血統はモン類ページの血統見出しへ送る
  const monTypeLink = hasMonTypePage
    ? `
    <div class="menu-grid blood-related-mon-type">
      <a class="menu-link menu-link--go" href="../"><span class="icon">${renderMonTypeIcon(bloodGate.monSlug, ROOT_PREFIX, 28)}</span> ${escapeHtml(bloodGate.mon)}のモンスター一覧</a>
    </div>`
    : '';
  const relatedSection = `

  <section class="section">
    <h2 class="section-title">関連ページ：${escapeHtml(bloodGate.mon)}の血統</h2>
${renderBloodPicker(context, { where: 'blood', monSlugs: [bloodGate.monSlug], currentMonSlug: bloodGate.monSlug, currentBlood: bloodGate.blood, indent: '    ' })}${monTypeLink}
  </section>`;

  const body = `<body class="blood-page">

<header>
  <div class="header-inner">
    <a href="${ROOT_PREFIX}index.html" class="logo"><img src="${ROOT_PREFIX}img/site/logo.png" alt="LINEモンスターファーム徹底攻略" width="260" height="125"></a>
    <nav>
      ${navMonsters}
      ${navAssist}
      ${navGacha}
    </nav>
  </div>
</header>

<main class="container">
  <p class="page-breadcrumb">${breadcrumbTop} &gt; ${breadcrumbMonsters} &gt; ${breadcrumbMonType} &gt; ${escapeHtml(bloodGate.blood)}種</p>
  <h1 class="page-title blood-page-title"><img class="blood-title-icon" src="${ROOT_PREFIX}${bloodTitleIcon.src}" alt="" width="${bloodTitleIcon.width}" height="${bloodTitleIcon.height}">${escapeHtml(bloodGate.blood)}種の技一覧</h1>

  <section class="section">
    <h2 class="section-title">間合い・ランク別の技</h2>
${renderSkillTable(skills, context, abilityById)}
  </section>${uniqueList}

  <section class="section">
    <h2 class="section-title">${escapeHtml(bloodGate.blood)}種のモンスター（${bloodGate.members.length}体）</h2>
    <div class="mon-card-grid">
${memberCards}
    </div>
  </section>${relatedSection}
</main>

<footer>
  &copy; 2026 LINEモンスターファーム徹底攻略 ／ 非公式ファンサイト
  ／ ${footerLinks}
</footer>

<script>
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 別の技へ切り替えるときは即座に閉じ、明示的に閉じたときだけアニメを見せる
  function closeRow(row, animate) {
    var box = row.querySelector('.skill-detail-anim');
    if (!box || !animate || reduced) {
      if (box) box.classList.remove('is-closing');
      row.hidden = true;
      return;
    }
    box.classList.add('is-closing');
    box.addEventListener('animationend', function () {
      box.classList.remove('is-closing');
      row.hidden = true;
    }, { once: true });
  }

  function closeAll() {
    var rows = document.querySelectorAll('.skill-detail');
    for (var i = 0; i < rows.length; i++) closeRow(rows[i], false);
    var chips = document.querySelectorAll('.skill-chip');
    for (var j = 0; j < chips.length; j++) chips[j].setAttribute('aria-expanded', 'false');
  }

  function setToggleLabel(toggle, open) {
    var label = toggle.querySelector('.skill-unique-label');
    if (label) label.textContent = open ? '固有技を隠す' : '固有技を見る';
  }

  // たたまれた固有技を指す導線（#sk-0001 など）から来たときは、その入れ物も開く
  function revealChip(chip) {
    if (!chip) return;
    var wrap = chip.closest('.skill-unique-wrap');
    if (!wrap || !wrap.hidden) return;
    wrap.hidden = false;
    var toggle = document.querySelector('.skill-unique-toggle[aria-controls="' + wrap.id + '"]');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'true');
      setToggleLabel(toggle, true);
    }
  }

  function openSkill(id) {
    var row = document.getElementById(id);
    if (!row) return null;
    closeAll();
    row.hidden = false;
    var chip = document.querySelector('.skill-chip[data-skill="' + id + '"]');
    if (chip) { revealChip(chip); chip.setAttribute('aria-expanded', 'true'); }
    return chip;
  }

  document.addEventListener('click', function (event) {
    var closer = event.target.closest('.skill-detail-close');
    if (closer) {
      var openRow = closer.closest('.skill-detail');
      if (openRow) {
        closeRow(openRow, true);
        var opener = document.querySelector('.skill-chip[data-skill="' + openRow.id + '"]');
        if (opener) { opener.setAttribute('aria-expanded', 'false'); opener.focus(); }
      }
      return;
    }
    var toggle = event.target.closest('.skill-unique-toggle');
    if (toggle) {
      var wrap = document.getElementById(toggle.getAttribute('aria-controls'));
      if (wrap) {
        var open = wrap.hidden;
        wrap.hidden = !open;
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        setToggleLabel(toggle, open);
      }
      return;
    }
    var chip = event.target.closest('.skill-chip');
    if (!chip) return;
    var id = chip.getAttribute('data-skill');
    var row = document.getElementById(id);
    if (!row) return;
    if (!row.hidden) {
      closeRow(row, true);
      chip.setAttribute('aria-expanded', 'false');
      return;
    }
    openSkill(id);
  });

  // モンスター詳細から ./#sk-0001 で来たときに、その技を開いて見せる
  function openFromHash() {
    var id = location.hash.slice(1);
    if (!/^sk-\\d{4}$/.test(id)) return;
    var chip = openSkill(id);
    if (chip) chip.scrollIntoView({ block: 'center' });
  }
  window.addEventListener('hashchange', openFromHash);
  openFromHash();
})();
<\/script>

</body>
`;
  const contentCharacters = visibleChars(body);
  const indexable = contentCharacters >= INDEXABLE_THRESHOLD;
  const robotsMeta = indexable ? '' : '\n  <meta name="robots" content="noindex,follow">';
  const adsense = indexable
    ? '\n  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7841397391542171" crossorigin="anonymous"></script>'
    : '';
  const html = `<!-- このファイルは build.js が自動生成しています。直接編集しないでください。 -->
<!-- 元データ: src/data/monster-skills.json / src/data/skill-abilities.json / src/data/monster-ids.json -->
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  ${GTM_TAG}
  <link rel="icon" href="${ROOT_PREFIX}favicon.ico" sizes="any">
  <link rel="icon" type="image/png" href="${ROOT_PREFIX}img/site/favicon.png">
  <link rel="apple-touch-icon" href="${ROOT_PREFIX}img/site/apple-touch-icon.png">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">${robotsMeta}
  <link rel="canonical" href="${canonical}">
  <script type="application/ld+json">${bloodBreadcrumbJson(bloodGate, hasMonTypePage)}</script>
  <link rel="stylesheet" href="${ROOT_PREFIX}style.css">
  <link rel="stylesheet" href="${ROOT_PREFIX}blood.css">
  <noscript><style>.skill-detail[hidden]{display:table-row}.skill-unique-wrap[hidden]{display:block}.skill-unique-toggle{display:none}</style></noscript>${adsense}
</head>
${body}</html>
`;
  return {
    path: `monsters/${bloodGate.monSlug}/${bloodGate.slug}/index.html`,
    html,
    title,
    description,
    canonical,
    priority: '0.6',
    indexable,
    contentCharacters,
  };
}

function writeIfChanged(relativePath, html) {
  return writeIfChangedAt(REPO, relativePath, html, DRY_RUN);
}

function createIdAvailability(idsJson) {
  const bloodOrder = idsJson.bloodOrder.map((name, index) => ({
    code: String(index + 1).padStart(2, '0'),
    name,
    slug: idsJson.bloodSlug[name],
  }));
  const specialEntries = Object.entries(idsJson.specialSub);
  const specialSub = Object.fromEntries(specialEntries.map(([name, from], index) => {
    const next = specialEntries[index + 1];
    return [name, { from, to: next ? next[1] - 1 : 99 }];
  }));
  const taken = [...idsJson.monsters]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(monster => ({ id: monster.id, name: monster.name }));
  return {
    note: 'build.js が生成。ID採番の正は generate-ids.js。このファイルは予測用の参照データ',
    bloodOrder,
    specialSub,
    taken,
    count: idsJson.count,
  };
}

function createPageBaseline(detailPages) {
  const pages = [...detailPages]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(page => ({
      id: page.id,
      baseline: page.baselineCharacters,
      current: page.contentCharacters,
      indexable: page.indexable,
    }));
  return {
    note: 'build.js が生成。baseline = 解説と編成を除いたページの可視文字数。threshold は解説がある体のインデックス基準（基礎データがある体は字数に関わらず対象）',
    threshold: DETAIL_EXPLANATION_THRESHOLD,
    pages,
  };
}

function createCmsSeed(context, detailPages) {
  const editorialById = new Map(context.editorial.map(entry => [entry.id, entry]));
  const detailPageById = new Map(detailPages.map(page => [page.id, page]));
  const monsters = [...context.monsters]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(monster => {
      const runtime = context.runtimeById.get(monster.id);
      const editorial = editorialById.get(monster.id) || {};
      const detailPage = detailPageById.get(monster.id);
      const image = resolveImage(monster.id, context, '');
      return {
        id: monster.id,
        arrayIndex: monster.arrayIndex,
        name: monster.name,
        aura: monster.aura,
        mon: monster.mon,
        mainBlood: monster.blood,
        subBlood: monster.subBlood,
        limited: runtime ? !!runtime.limited : false,
        limitedLabel: runtime && runtime.limitedLabel ? runtime.limitedLabel : '',
        image: image.filename,
        imageSource: image.source,
        gwImg: runtime && runtime.gwImg != null ? runtime.gwImg : null,
        url: monster.url,
        explanation: editorial.explanation || '',
        formations: Array.isArray(editorial.formations) ? editorial.formations : [],
        author: editorial.author || '',
        contributors: Array.isArray(editorial.contributors) ? editorial.contributors : [],
        createdAt: editorial.createdAt || '',
        updatedAt: editorial.updatedAt || '',
        releasedAt: editorial.releasedAt || '',
        baseline: detailPage.baselineCharacters,
        current: detailPage.contentCharacters,
        indexable: detailPage.indexable,
      };
    });
  return {
    note: 'build.js が生成。管理画面（GAS）の初期データ用。手で編集しない',
    threshold: DETAIL_EXPLANATION_THRESHOLD,
    count: monsters.length,
    monsters,
  };
}

// lastmodFor(loc) を渡すと、全URLの <loc> の直後に <lastmod> を入れる（手書きURLの古い <lastmod> は差し替える）。
// 渡さない呼び出しはURLの集合と件数の検査だけに使う（build-spec 5-4）。
function renderSitemap(existingXml, pages, lastmodFor = null) {
  const urlBlockPattern = /  <url>\n[\s\S]*?  <\/url>\n?/g;
  const matches = [...existingXml.matchAll(urlBlockPattern)];
  const generatedUrlPattern = /<loc>https:\/\/line-monster-farm-tetteikouryaku\.com\/(?:monsters\/(?:[^/]+\/(?:index\.html)?|[^/]+\/[^/]+\/(?:index\.html)?|[^/]+\/[^/]+\/\d{4}\.html)|cards\/[^/]+\.html|gacha\/(?:\d{8}-\d+\.html)?)<\/loc>/;
  const existingBlocks = matches
    .map(match => match[0])
    .filter(block => !generatedUrlPattern.test(block));

  if (existingBlocks.length !== 27) {
    throw new Error(`sitemap.xml の手書きURLが27件ではありません: ${existingBlocks.length}件`);
  }

  const header = existingXml.slice(0, matches[0].index);
  const withLastmod = block => {
    const stripped = block.replace(/    <lastmod>[^<]*<\/lastmod>\n/g, '');
    if (!lastmodFor) return stripped;
    return stripped.replace(/(    <loc>([^<]+)<\/loc>\n)/, (line, _, loc) => `${line}    <lastmod>${lastmodFor(loc)}</lastmod>\n`);
  };
  const generatedBlocks = pages.map(page => withLastmod(`  <url>
    <loc>${page.canonical}</loc>
    <priority>${page.priority}</priority>
  </url>
`)).join('');
  const sitemap = `${header}${existingBlocks.map(withLastmod).join('')}${generatedBlocks}</urlset>\n`;

  const urlCount = (sitemap.match(/<url>/g) || []).length;
  const expectedUrlCount = existingBlocks.length + pages.length;
  if (urlCount !== expectedUrlCount) {
    throw new Error(`sitemap.xml のURLが${expectedUrlCount}件ではありません: ${urlCount}件`);
  }
  if (lastmodFor && (sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g) || []).length !== urlCount) {
    throw new Error('sitemap.xml の全URLに <lastmod> を入れられませんでした');
  }
  return sitemap;
}

// 書き出し済みの公開ファイルから可視テキストのハッシュを取り、前回と変わったURLだけ lastmod を今日（JST）へ進める。
// --dry では書き出しをしないため、ディスク上の（前回の）ファイルで計算する
function computeSitemapLastmod(sitemapXml, today) {
  const lastmodPath = path.join(REPO, sitemapLastmod.LASTMOD_FILE);
  const previous = fs.existsSync(lastmodPath)
    ? sitemapLastmod.parseLastmodJson(fs.readFileSync(lastmodPath, 'utf8'))
    : {};
  const current = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, loc]) => {
    const key = sitemapLastmod.locToKey(loc, SITE_URL);
    const file = path.join(REPO, sitemapLastmod.keyToFile(key));
    if (!fs.existsSync(file)) throw new Error(`sitemap の URL に対応するファイルがありません: ${loc}`);
    return { key, hash: sitemapLastmod.contentHash(fs.readFileSync(file, 'utf8')) };
  });
  return sitemapLastmod.updateEntries(previous, current, today);
}

function validatePages(pages) {
  const indexablePages = pages.filter(page => page.indexable);
  const thin = indexablePages.filter(page => page.contentCharacters < INDEXABLE_THRESHOLD);
  if (thin.length) {
    throw new Error(`本文量800字未満のページ: ${thin.map(page => `${page.path} (${page.contentCharacters}字)`).join(', ')}`);
  }

  for (const field of ['title', 'canonical']) {
    const values = pages.map(page => page[field]);
    if (new Set(values).size !== values.length) {
      throw new Error(`${field} がユニークではありません`);
    }
  }

  const descriptions = indexablePages.map(page => page.description);
  if (new Set(descriptions).size !== descriptions.length) {
    throw new Error('description がユニークではありません');
  }

  const invalidDescriptions = indexablePages.filter(page => page.description.length < 40 || page.description.length > 140);
  if (invalidDescriptions.length) {
    throw new Error(`meta description が40〜140字ではありません: ${invalidDescriptions.map(page => page.path).join(', ')}`);
  }
}

function linkExists(target, generatedPaths) {
  return generatedPaths.has(target) || fs.existsSync(path.join(REPO, target));
}

/**
 * 能力の評価値とTier（P15-4b 第2段）。docs/ability-scoring-design.md が正で、式は src/lib/ability-score.js。
 * ページにはまだ出さない（描画は build-spec 5-12 の別PR）。CMS公開のたびに再計算され、新しい能力が入れば境界も動く。
 */
function createAbilityScores(assistCards) {
  const abilities = readJson('src/data/assist-abilities.json').abilities;
  const rubric = readJson('src/data/ability-rubric.json');
  const { rows, groups, cut } = computeAbilityScores({ abilities, cards: assistCards, rubric, parser: abilityParser });
  return {
    schemaVersion: 1,
    note: 'build.js が生成。能力の評価値（与ダメ上昇Lv1＝1点）とTier。Tierは公開しない。手で編集しない。式と値は src/lib/ability-score.js と src/data/ability-rubric.json',
    generatedFrom: ['src/data/assist-abilities.json', 'src/data/assist-cards.json', 'src/data/ability-rubric.json'],
    counts: {
      target: rows.length,
      groups,
      tier: [1, 2, 3, 4].map(tier => rows.filter(row => row.tier === tier).length),
      held: rows.filter(row => row.held).length,
      unreviewed: rows.filter(row => !row.reviewed).length,
    },
    tierCut: cut,
    abilities: rows,
  };
}

function logBuild(inputs, gates, monTypeGates, bloodGates, bloodPages, outputCounts, context, brokenLinks) {
  const taxonomyCounts = countTaxonomyEntries(inputs.taxonomy);
  const noindex = gates.filter(entry => !entry.indexable);
  const indexable = gates.filter(entry => entry.indexable);
  const excludedMonTypes = monTypeGates.filter(monType => !monType.eligible);
  const eligibleMonTypes = monTypeGates.filter(monType => monType.eligible);

  console.log('=== 入力 ===');
  console.log(`  monster-ids        ${inputs.allMonsters.length}件（準備中 ${inputs.hiddenMonsterById.size}件）`);
  console.log(`  monsters-editorial  ${inputs.editorial.length}件`);
  console.log(`  monster-images     ${Object.keys(inputs.images).length}件`);
  console.log(`  taxonomy           血統${taxonomyCounts.bloods}件 / モン類${taxonomyCounts.monTypes}件`);
  const basicsList = (inputs.basicsJson && inputs.basicsJson.monsters) || [];
  console.log(`  monster-basics     ${basicsList.length}体（素質 ${basicsList.filter(entry => entry.talent).length} / 地形 ${basicsList.filter(entry => entry.terrain).length} / 間合い ${basicsList.filter(entry => entry.range).length}）`);
  console.log('');
  console.log('=== ゲート判定 ===');
  console.log(`  詳細ページ  生成 ${gates.length}件 / インデックス ${indexable.length}件 / noindex ${noindex.length}件`);
  const withExplanation = new Set(inputs.editorial.filter(entry => String(entry.explanation || '').trim()).map(entry => entry.id));
  const nearThreshold = noindex
    .filter(entry => withExplanation.has(entry.id) && entry.contentCharacters >= 900 && entry.contentCharacters < DETAIL_EXPLANATION_THRESHOLD)
    .sort((a, b) => a.contentCharacters - b.contentCharacters || Number(a.id) - Number(b.id));
  console.log(`  インデックス条件：解説があって可視${DETAIL_EXPLANATION_THRESHOLD}字以上、または基礎データあり`);
  console.log(`  昇格まであと少し（解説あり・可視900〜999字）: ${nearThreshold.length}件`);
  for (const entry of nearThreshold) {
    console.log(`    ${entry.id} ${entry.name}  ${entry.contentCharacters}字（あと${DETAIL_EXPLANATION_THRESHOLD - entry.contentCharacters}字）`);
  }
  const noindexNoExplanation = noindex.filter(entry => !withExplanation.has(entry.id)).length;
  console.log(`  解説も基礎データも無くnoindex: ${noindexNoExplanation}件（基礎データを登録すると昇格）`);
  console.log(`  モン類ページ 生成 ${eligibleMonTypes.length}件（${eligibleMonTypes.map(monType => monType.name).join(' → ')}） / 除外 ${excludedMonTypes.length}件`);
  for (const monType of excludedMonTypes) {
    console.log(`    ${monType.name}: ${monType.reasons.join(' / ')}`);
  }
  for (const monType of eligibleMonTypes.filter(item => item.notes.length)) {
    console.log(`    ${monType.name}: ${monType.notes.join(' / ')}`);
  }
  const skippedBloods = bloodGates.filter(bloodGate => !bloodGate.eligible);
  const allSkills = (inputs.skillsJson && inputs.skillsJson.skills) || [];
  const skillCount = allSkills.length;
  const uniqueCount = allSkills.filter(skill => skill.unique).length;
  if (!skillCount) {
    console.log('  血統ページ   技データが0件のため生成なし');
  } else {
    console.log(`  血統ページ  生成 ${bloodPages.length}件 / 技 ${skillCount}件（共通${skillCount - uniqueCount}・専用${uniqueCount}）`);
    for (const page of bloodPages) {
      console.log(`    ${page.path}  ${page.contentCharacters}字${page.indexable ? '' : `（noindex・あと${INDEXABLE_THRESHOLD - page.contentCharacters}字）`}`);
    }
    for (const bloodGate of skippedBloods) {
      console.log(`    ${bloodGate.blood}: ${bloodGate.reasons.join(' / ')}`);
    }
  }
  console.log('');
  console.log('=== 出力 ===');
  console.log(`  新規 ${outputCounts.new}件 / 更新 ${outputCounts.updated}件 / 変更なし ${outputCounts.unchanged}件`);
  console.log(`  合計 ${outputCounts.total} ページ`);
  console.log('');
  console.log('=== 警告 ===');
  if (!inputs.taxonomy) {
    console.log('  taxonomy.json が無いため、モン類ページを運営者の文なしで生成しました');
  }
  for (const formation of context.skippedEmptyFormations) {
    console.log(`  空の編成をスキップ: ${formation.id} ${formation.name} ${formation.title}`);
  }
  const fallback = [...context.fallbackImages.entries()];
  console.log(`  画像がGameWithにフォールバック ${fallback.length}件${fallback.length ? `: ${fallback.map(([id, name]) => `${id} ${name}`).join(', ')}` : ''}`);
  const missingCards = [...context.missingCardIds];
  console.log(`  cards-data.js に存在しないカードID ${missingCards.length}件${missingCards.length ? `: ${missingCards.map(id => JSON.stringify(id)).join(', ')}` : ''}`);
  console.log(`  リンク先が存在しないリンク ${brokenLinks.length}件${brokenLinks.length ? `: ${brokenLinks.join(', ')}` : ''}`);
}

function main() {
  const inputs = loadInputs();
  validateSkillData(inputs.skillsJson, inputs.skillAbilitiesJson, inputs.idsJson, inputs.skillBuffsJson);
  const detailEntries = createDetailEntries(inputs);
  const monTypeGates = gateMonTypes(inputs);
  const bloodGates = gateBloods(inputs);
  const eligibleMonTypes = monTypeGates.filter(monType => monType.eligible);
  const eligibleBloods = bloodGates.filter(bloodGate => bloodGate.eligible);
  const context = createBuildContext(inputs, eligibleMonTypes, eligibleBloods);
  // 能力の評価値は詳細ページの描画より先に計算する（相性のいいアシスト能力が使う）
  const abilityScores = createAbilityScores(inputs.assistCards);
  // 準備中カードの能力は、カードページが無いので相性のいいアシスト能力に出さない
  const hiddenCardIds = new Set(inputs.assistCards.filter(card => card.hidden === true).map(card => card.cardId));
  context.abilityRecommend = {
    scoreRows: abilityScores.abilities.filter(row => !hiddenCardIds.has(row.cardId)),
    abilityById: new Map(readJson('src/data/assist-abilities.json').abilities.map(ability => [ability.abilityId, ability])),
    cardById: new Map(inputs.publicAssistCards.map(card => [card.cardId, card])),
    scorer: createAbilityScorer(readJson('src/data/ability-rubric.json')),
    parser: abilityParser,
  };
  const monsterIndex = renderMonsterIndex(
    fs.readFileSync(path.join(REPO, 'monsters.html'), 'utf8'),
    context
  );
  assertHiddenNotPublished(
    REPO,
    [...inputs.hiddenMonsterById.values()].map(monster => monster.url.replace(/^\//, '')),
    'モンスター'
  );
  const redirectMap = renderRedirectMap(inputs.monsters);
  const detailPages = detailEntries.map(entry => {
    const monster = inputs.monsterById.get(entry.id);
    const rendered = renderDetail(entry, context);
    const bare = renderDetail({ ...entry, explanation: '', formations: [] }, context);
    const title = `${monster.name}（${monster.blood}・${monster.mon}）| LINEモンスターファーム徹底攻略`;
    return {
      id: monster.id,
      name: monster.name,
      path: monster.url.replace(/^\//, ''),
      html: rendered.html,
      title,
      description: rendered.description,
      canonical: `${SITE_URL}${monster.url}`,
      priority: '0.7',
      indexable: rendered.indexable,
      contentCharacters: rendered.contentCharacters,
      baselineCharacters: bare.contentCharacters,
    };
  });
  context.indexableDetailIds = new Set(
    detailPages.filter(page => page.indexable).map(page => page.id)
  );
  const monTypePages = eligibleMonTypes.map(monType => {
    const html = renderMonType(monType, context);
    const monsters = inputs.monsters.filter(monster => monster.monSlug === monType.slug);
    const bloodCount = new Set(monsters.map(monster => monster.blood)).size;
    return {
      path: `monsters/${monType.slug}/index.html`,
      html,
      title: `${monType.name}のモンスター一覧（${monsters.length}体・${bloodCount}血統）| LINEモンスターファーム徹底攻略`,
      description: monTypeDescription(monType, context),
      canonical: `${SITE_URL}/monsters/${monType.slug}/`,
      priority: '0.6',
      indexable: true,
      contentCharacters: visibleChars(html),
    };
  });
  const bloodPages = eligibleBloods.map(bloodGate => renderBloodPage(
    bloodGate,
    context,
    context.abilityById
  ));
  const pages = detailPages.concat(monTypePages, bloodPages);
  const idAvailability = createIdAvailability(inputs.idsJson);
  const pageBaseline = createPageBaseline(detailPages);
  const cmsSeed = createCmsSeed(context, detailPages);

  validatePages(pages);
  const detailPageById = new Map(detailPages.map(page => {
    return [path.basename(page.path, '.html'), page];
  }));
  // 解説の無い体も「相性のいいアシスト能力」などで800字を超えればインデックス対象になる（P15-4b）。
  // 既存のURL順（解説DBの順）を保ったまま、解説の無い体はID順で後ろに足す
  const editorialIds = new Set(inputs.editorial.map(entry => entry.id));
  const sitemapPages = inputs.editorial
    .map(entry => detailPageById.get(entry.id))
    .concat(detailPages.filter(page => !editorialIds.has(page.id)).sort((a, b) => a.id.localeCompare(b.id)))
    .filter(page => page && page.indexable)
    .concat([...monTypePages].sort((a, b) => {
      // sitemap.xml は表示順ではないため、既存の決定的なURL順を維持する。
      return inputs.sitemap.indexOf(`<loc>${a.canonical}</loc>`)
        - inputs.sitemap.indexOf(`<loc>${b.canonical}</loc>`);
    }));
  // トップの「モン類から探す」を先に差し替え、ガチャの差し替えへ渡す（ガチャが無い回は下で単独に書く）
  const topIndexSource = renderTopMonTypeNav(fs.readFileSync(path.join(REPO, 'index.html'), 'utf8'), context);
  const assistBuild = buildAssistPages({
    dryRun: DRY_RUN,
    gachaAppearancesFor: cardId => renderGachaAppearances(
      publishedGachas(inputs.gachasJson), 'card', cardId, '../'
    ),
    monsterMentionsFor: createCardMentionRenderer(readJson('src/data/assist-abilities.json').abilities, context),
  });
  const gachaBuild = buildGachaPages({
    root: REPO,
    outputRoot: REPO,
    dryRun: DRY_RUN,
    now: resolveBuildNow(),
    gachaDb: inputs.gachasJson,
    typeDb: inputs.gachaTypesJson,
    monsterDb: inputs.allMonsters,
    editorialDb: inputs.allEditorial,
    cardDb: inputs.assistCards,
    indexSource: topIndexSource,
    rerollSource: fs.readFileSync(path.join(REPO, 'reroll.html'), 'utf8'),
  });
  const bloodSitemapPages = bloodPages
    .filter(page => page.indexable)
    .map(page => ({ canonical: page.canonical, priority: page.priority }));
  const allSitemapPages = sitemapPages.concat(bloodSitemapPages, assistBuild.sitemapPages, gachaBuild.sitemapPages);
  // ここではURLの集合と件数だけを確かめる。lastmod は全ページを書き出した後に付ける
  const sitemapUrls = renderSitemap(inputs.sitemap, allSitemapPages);
  const brokenLinks = context.linkTargets.filter(target => !linkExists(target, context.generatedPaths));
  if (brokenLinks.length) {
    throw new Error(`リンク先が存在しません: ${brokenLinks.join(', ')}`);
  }

  const outputCounts = {
    new: 0,
    updated: 0,
    unchanged: 0,
    total: pages.length + 7 + gachaBuild.outputs.length,
  };
  for (const output of gachaBuild.outputs) outputCounts[output.state]++;
  for (const page of pages) {
    outputCounts[writeIfChanged(page.path, page.html)]++;
  }
  if (!gachaBuild.outputs.some(output => output.path === 'index.html')) {
    outputCounts[writeIfChanged('index.html', topIndexSource)]++;
    outputCounts.total++;
  }
  outputCounts[writeIfChanged('monsters.html', monsterIndex)]++;
  // 秘伝効果一覧の表は JSON から静的HTMLで出す（JS を動かさなくても表が読める。P-006 #7）
  outputCounts[writeIfChanged('ikusei/hiden-kouka.html', renderHidenKoukaPage(
    fs.readFileSync(path.join(REPO, 'ikusei/hiden-kouka.html'), 'utf8'),
    readJson('src/data/hiden-kouka.json')
  ))]++;
  outputCounts.total++;
  outputCounts[writeIfChanged('monsters/redirect-map.js', redirectMap)]++;
  const lastmod = computeSitemapLastmod(sitemapUrls, sitemapLastmod.jstDate(resolveBuildNow()));
  const sitemap = renderSitemap(inputs.sitemap, allSitemapPages, loc => {
    return lastmod.entries[sitemapLastmod.locToKey(loc, SITE_URL)].lastmod;
  });
  outputCounts[writeIfChanged('sitemap.xml', sitemap)]++;
  outputCounts[writeIfChanged(
    sitemapLastmod.LASTMOD_FILE,
    sitemapLastmod.renderLastmodJson(lastmod.entries)
  )]++;
  outputCounts.total++;
  outputCounts[writeIfChanged(
    'src/data/id-availability.json',
    JSON.stringify(idAvailability, null, 2) + '\n'
  )]++;
  outputCounts[writeIfChanged(
    'src/data/page-baseline.json',
    JSON.stringify(pageBaseline, null, 2) + '\n'
  )]++;
  outputCounts[writeIfChanged(
    'src/data/cms-seed.json',
    JSON.stringify(cmsSeed, null, 2) + '\n'
  )]++;
  // 対応表はカードDBの射影として毎回生成し、カード追加時の手作業を不要にする。
  outputCounts[writeIfChanged(
    LMFDB_CARD_MAP_FILE,
    renderLmfdbCardMap(inputs.assistCards)
  )]++;
  // 1能力1行で書く（差分が能力単位で読め、ファイルも軽い）
  const { abilities: scoreRows, ...scoreHead } = abilityScores;
  const scoreJson = JSON.stringify(scoreHead, null, 2).replace(/\n}$/, ',\n  "abilities": [\n' + scoreRows.map(row => '    ' + JSON.stringify(row)).join(',\n') + '\n  ]\n}');
  outputCounts[writeIfChanged('src/data/ability-scores.json', scoreJson + '\n')]++;
  outputCounts.total++;
  logBuild(inputs, detailPages, monTypeGates, bloodGates, bloodPages, outputCounts, context, brokenLinks);
  const lastmodDates = Object.values(lastmod.entries).map(entry => entry.lastmod).sort();
  console.log(`  sitemap lastmod    据え置き ${lastmod.counts.kept} / 中身が変わった ${lastmod.counts.changed} / 新規 ${lastmod.counts.added} / 外れた ${lastmod.counts.removed}（${lastmodDates[0]}〜${lastmodDates[lastmodDates.length - 1]}）`);
  const { counts, tierCut } = abilityScores;
  console.log(`  ability-scores     評価対象 ${counts.target}件（${counts.groups}種） / Tier1〜4 ${counts.tier.join('/')} / 境界 ${tierCut[1]}・${tierCut[2]}・${tierCut[3]}点`);
  if (counts.unreviewed) {
    const names = abilityScores.abilities.filter(row => !row.reviewed).map(row => `${row.abilityId} ${row.name}`);
    console.log(`  未点検の能力 ${counts.unreviewed}件（node scripts/audit-ability-reading.js --new で読み方を点検）: ${names.join(', ')}`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`ビルド失敗: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  MON_ORDER,
  SKILL_RANGES,
  SKILL_RANKS,
  SKILL_AURAS,
  SKILL_GRADE_PATTERN,
  SKILL_RARITY_MIN,
  SKILL_RARITY_MAX,
  SKILL_BUFF_KINDS,
  NON_BUFF_TOKENS,
  SKILL_ICON_DIR,
  SKILL_ICON_FILE_PATTERN,
  loadSkillIcons,
  renderSkillIcon,
  renderSkillChip,
  renderSkillDetailRow,
  renderSkillSummaryRow,
  skillTableRanks,
  validateSkillData,
  selectCurrentVersions,
  skillVersionKey,
  abilityVersionKey,
  detectBuffs,
  PICKUP_SLOTS,
  GACHA_EXCERPT_CHARS,
  GACHA_GATE_VISIBLE_CHARS,
  GACHA_GATE_EXPLANATION,
  resolveBuildNow,
  visibleChars,
  validateGachaData,
  buildGachaPages,
  replaceMarkerBlock,
  selectRerollGacha,
  renderGachaAppearances,
};
