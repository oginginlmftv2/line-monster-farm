#!/usr/bin/env node
/**
 * ルール検証スクリプト（Claude Code / Codex 共通）
 *
 *   node scripts/verify.js          検証
 *   node scripts/verify.js --lock   現在の状態をロックファイルに記録（初回のみ）
 *
 * AGENTS.md に書かれたルールのうち、機械的に判定できるものを実装している。
 * 文章のルールは読み飛ばされることがあるが、これは落ちる。
 * 新しいルールを作るときは、まずここに実装できないかを検討すること。
 *
 * 検査が成立しない項目（対象がまだ存在しない等）は SKIP になる。
 * SKIP は失敗ではない。段階的に増えていくことを前提にしている。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { MON_ORDER, PICKUP_SLOTS, validateGachaData, validateSkillData, SKILL_RANGES, SKILL_RANKS, SKILL_ICON_DIR, SKILL_ICON_FILE_PATTERN, loadSkillIcons, skillTableRanks } = require('../build');

const REPO = process.cwd();
const LOCK = path.join(REPO, 'src', 'data', 'repo-guard.lock.json');

let fail = 0, warn = 0, pass = 0, skip = 0;
const ok = m => { pass++; console.log(`  PASS  ${m}`); };
const ng = m => { fail++; console.log(`  FAIL  ${m}`); };
const wn = m => { warn++; console.log(`  WARN  ${m}`); };
const sk = m => { skip++; console.log(`  SKIP  ${m}`); };
const head = t => console.log(`\n■ ${t}`);

const exists = p => fs.existsSync(path.join(REPO, p));
const read = p => fs.readFileSync(path.join(REPO, p), 'utf8');

function gachaBuildPostprocessIssues(buildSource) {
  const issues = [];
  if (buildSource.includes('integrateCardGachaAppearances')) issues.push('build.jsにカード詳細の後処理差し込みが残っている');
  if (/readFileSync\s*\([^;\n]*cards\/[A-Za-z0-9_$'"`{}.+/ -]*\.html/.test(buildSource)) issues.push('build.jsが生成済みcards/*.htmlを読み直している');
  return issues;
}

// 本文量（可視テキストと画像のalt。script/style/タグを除外）
function contentChars(html) {
  const b = html.replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/<style[\s\S]*?<\/style>/gi, '');
  const imageAltText = [...b.matchAll(/<img\b[^>]*\balt=(["'])(.*?)\1/gi)]
    .map(match => match[2])
    .join(' ');
  const visibleText = b.replace(/<[^>]+>/g, ' ');
  return `${visibleText} ${imageAltText}`.replace(/\s+/g, ' ').trim().length;
}

// ---------------------------------------------------------------- 保護対象
const PROTECTED_HTML = [
  'index.html', 'beginner.html', 'newbie.html', 'tips.html', 'reroll.html',
  'privacy.html', 'profile.html', 'contact.html', 'diary.html',
  'monsters.html', 'assist.html', 'motonoyatu.html',
  'ikusei/road-hiden.html', 'ikusei/beginner.html', 'ikusei/hiden.html',
  'ikusei/sogo.html', 'ikusei/sogo-ikusei.html', 'ikusei/solomon.html',
  'ikusei/grand-slam.html', 'ikusei/grand-slam-chorenzen.html',
  'ikusei/lord-of-masters.html', 'ikusei/hiden-kouka.html', 'ikusei/eiyu-tensho.html',
].filter(p => p !== 'ikusei/beginner.html');   // 存在しないものは除外

// Search Console の所有権確認ファイル。削除すると計測権限を失う
const SEARCH_CONSOLE_FILE = 'google59378bd79752d094.html';

const DORMANT = [
  'assist-card-data.js', 'lMfDB_abilities.json', 'lmfdb_abilities_data.json',
  'lMfdb-index-20-23.html',
  'ability-db.html', 'ability-search.html', 'ability-ranking.html',
  'assist-card-search.html', 'assist-ranking.html', 'bbs.html', 'friend.html',
  'game-2048.html', 'game-runner.html', 'monster-quiz.html',
  'monsuta-shindan.html', 'npc-regen.html', 'abilitypoint/index.html',
];

// ---------------------------------------------------------------- ロック
function orderFingerprint(limit) {
  const src = read('monsters-data.js');
  const names = [...src.matchAll(/\{\s*name:\s*'([^']+)'/g)].map(m => m[1]);
  const selected = Number.isInteger(limit) ? names.slice(0, limit) : names;
  return {
    count: selected.length,
    hash: crypto.createHash('sha256').update(selected.join('\0')).digest('hex').slice(0, 16),
  };
}

if (process.argv.includes('--lock')) {
  const fp = orderFingerprint();
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  fs.writeFileSync(LOCK, JSON.stringify({
    note: 'monsters-data.js の配列順を固定するためのロック。意図して並べ替えた場合のみ --lock で更新すること。',
    monstersOrder: fp,
    lockedAt: new Date().toISOString().slice(0, 10),
  }, null, 1));
  console.log(`ロックしました: ${LOCK}`);
  console.log(`  ${fp.count}体 / hash=${fp.hash}`);
  process.exit(0);
}

console.log('ルール検証  (AGENTS.md)');

// ---------------------------------------------------------------- 1
head('1. 公開URLの不変性');
{
  const missing = PROTECTED_HTML.filter(p => !exists(p));
  if (missing.length) ng(`保護対象のHTMLが見つからない（移動・削除された可能性）: ${missing.join(', ')}`);
  else ok(`保護対象 ${PROTECTED_HTML.length} ファイルがすべて存在`);

  if (!exists(SEARCH_CONSOLE_FILE)) {
    ng(`Search Console の所有権確認ファイルが無い: ${SEARCH_CONSOLE_FILE}`
      + '  ★削除するとSearch Consoleの権限を失います。ルート直下に戻してください');
  } else ok(`Search Console 所有権確認ファイル ${SEARCH_CONSOLE_FILE}`);
}

// ---------------------------------------------------------------- 2
head('2. 休止中ファイルの保全');
{
  const gone = DORMANT.filter(p => !exists(p));
  if (gone.length) ng(`休止中ファイルが削除されている: ${gone.join(', ')}`);
  else ok(`休止中ファイル ${DORMANT.length} 件がすべて存在`);
}

// ---------------------------------------------------------------- 3
head('3. monsters-data.js の配列順');
if (!exists('monsters-data.js')) sk('monsters-data.js がない');
else if (!exists(path.relative(REPO, LOCK))) sk('ロック未作成（node scripts/verify.js --lock で作成）');
else {
  const locked = JSON.parse(read(path.relative(REPO, LOCK))).monstersOrder;
  const now = orderFingerprint();
  if (locked.hash !== now.hash) {
    const lockedPrefix = orderFingerprint(locked.count);
    if (now.count > locked.count && lockedPrefix.hash === locked.hash) {
      wn(`配列順を維持した末尾追加を確認（${locked.count}体 → ${now.count}体）。`
        + ' 意図した追加なら --lock で更新すること');
    } else {
      ng(`配列順が変更されている（${locked.count}体 → ${now.count}体 / hash不一致）`
        + '  ★Firestoreの解説データが別モンスターに紐づく危険があります');
    }
  } else ok(`配列順に変更なし（${now.count}体）`);
}

// ---------------------------------------------------------------- 4
head('4. モンスターIDの整合');
if (!exists('src/data/monster-ids.json')) sk('monster-ids.json 未生成');
else {
  const j = JSON.parse(read('src/data/monster-ids.json'));
  const ids = j.monsters.map(m => m.id);
  const dup = ids.filter((v, i) => ids.indexOf(v) !== i);
  if (dup.length) ng(`ID重複: ${[...new Set(dup)].join(', ')}`);
  else ok(`ID重複なし（${ids.length}件）`);

  const badFmt = j.monsters.filter(m => !/^\d{4}$/.test(m.id));
  if (badFmt.length) ng(`ID書式が4桁でない: ${badFmt.slice(0, 5).map(m => m.id + '/' + m.name).join(', ')}`);
  else ok('ID書式（4桁）が正しい');

  // 確定IDが振り直されていないか
  if (exists('src/data/sheet-sortorder.json')) {
    const sheet = JSON.parse(read('src/data/sheet-sortorder.json')).monsters;
    const cur = new Map(j.monsters.map(m => [m.name, m.sortOrder]));
    const changed = sheet.filter(s => cur.has(s.name) && cur.get(s.name) !== s.sortOrder);
    if (changed.length) ng(`確定IDが振り直されている: ${changed.slice(0, 5).map(s => s.name).join(', ')}`);
    else ok(`確定ID ${sheet.length} 件が維持されている`);
  } else sk('sheet-sortorder.json がない');
}

// ---------------------------------------------------------------- 5
head('5. robots.txt と sitemap.xml の整合');
if (!exists('robots.txt') || !exists('sitemap.xml')) sk('robots.txt または sitemap.xml がない');
else {
  const dis = read('robots.txt').split('\n')
    .filter(l => l.startsWith('Disallow:'))
    .map(l => l.replace('Disallow:', '').trim().replace(/^\//, ''));
  const locs = [...read('sitemap.xml').matchAll(/<loc>https?:\/\/[^/]+\/(.*?)<\/loc>/g)].map(m => m[1]);
  const conflict = locs.filter(u => dis.includes(u));
  if (conflict.length) ng(`sitemapに載っているがrobotsでブロック: ${conflict.join(', ')}`);
  else ok(`矛盾なし（sitemap ${locs.length}URL / Disallow ${dis.length}件）`);

  const disallowNoindex = dis.filter(file => {
    if (!file || file.endsWith('/') || !exists(file)) return false;
    return [...read(file).matchAll(/<meta\b[^>]*>/gi)].some(match =>
      /\bname\s*=\s*["']robots["']/i.test(match[0])
      && /\bcontent\s*=\s*["'][^"']*\bnoindex\b[^"']*["']/i.test(match[0]));
  });
  if (disallowNoindex.length) {
    ng(`Disallow されているが noindex を持つ ${disallowNoindex.length}件: ${disallowNoindex.join(', ')}`);
  } else ok(`Disallow と noindex の矛盾なし（Disallow ${dis.length}件）`);

  // 旧URL（monster.html?id=）は恒久削除の対象。sitemap-legacy.xml 専用で、
  // 本体のsitemap.xmlへ混ぜるとnoindexページを再度インデックス候補にしてしまう。
  const legacyInSitemap = locs.filter(u => /monster\.html\?id=/.test(u));
  if (legacyInSitemap.length) {
    ng(`sitemap.xml に旧URLが混入している ${legacyInSitemap.length}件: ${legacyInSitemap.slice(0, 5).join(', ')}`);
  } else ok('sitemap.xml に旧URL（monster.html?id=）の混入なし');

  const missingFile = locs.filter(u => u && !exists(u));
  if (missingFile.length) ng(`sitemapのURLに対応するファイルがない: ${missingFile.join(', ')}`);
  else ok('sitemapの全URLにファイルが存在');

  // AdSense審査の基本：どのページのフッターからも運営者・お問い合わせ・プライバシーへ行ける（P-006 #5）。
  // 相対リンクを解決し、ルート直下の3ファイルを指していることまで見る
  const FOOTER_TARGETS = ['profile.html', 'contact.html', 'privacy.html'];
  const footerMissing = [];
  for (const loc of locs) {
    const file = loc === '' || loc.endsWith('/') ? `${loc}index.html` : loc;
    if (!exists(file)) continue;
    const footer = (read(file).match(/<footer\b[\s\S]*?<\/footer>/i) || [''])[0];
    const targets = new Set([...footer.matchAll(/\bhref\s*=\s*["']([^"'#?]+)/gi)]
      .map(match => path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]))));
    const lacking = FOOTER_TARGETS.filter(target => !targets.has(target));
    if (lacking.length) footerMissing.push(`${file}（${lacking.join('・')}なし）`);
  }
  if (footerMissing.length) {
    ng(`sitemap掲載ページのフッターに運営者・お問い合わせ・プライバシーの3リンクがない ${footerMissing.length}件: ${footerMissing.slice(0, 5).join(', ')}`);
  } else ok(`sitemap掲載ページ ${locs.length}件すべてのフッターに運営者・お問い合わせ・プライバシーの3リンク`);
}

// ---------------------------------------------------------------- 6
head('6. 生成ページの品質');
{
  const genDirs = ['monsters'];
  const gen = [];
  for (const d of genDirs) {
    const abs = path.join(REPO, d);
    if (!fs.existsSync(abs)) continue;
    const walk = p => {
      for (const e of fs.readdirSync(p, { withFileTypes: true })) {
        const fp = path.join(p, e.name);
        if (e.isDirectory()) walk(fp);
        else if (e.name.endsWith('.html') && e.name !== 'monster.html') gen.push(fp);
      }
    };
    walk(abs);
  }
  if (!gen.length) sk('生成ページがまだない');
  else {
    const sitemapPaths = exists('sitemap.xml')
      ? new Set([...read('sitemap.xml').matchAll(/<loc>https?:\/\/[^/]+\/(.*?)<\/loc>/g)]
        .map(match => match[1].endsWith('/') ? match[1] + 'index.html' : match[1]))
      : null;
    const indexableGen = sitemapPaths
      ? gen.filter(f => sitemapPaths.has(path.relative(REPO, f).replace(/\\/g, '/')))
      : gen;
    const thin = indexableGen.filter(f => contentChars(fs.readFileSync(f, 'utf8')) < 800);
    if (thin.length) ng(`本文量800字未満のページ ${thin.length}件: `
      + thin.slice(0, 5).map(f => path.relative(REPO, f)).join(', '));
    else ok(`インデックス対象の生成ページ ${indexableGen.length}件すべて本文量800字以上`);

    const noCanon = gen.filter(f => !/rel=["']canonical["']/.test(fs.readFileSync(f, 'utf8')));
    if (noCanon.length) ng(`canonical欠落 ${noCanon.length}件`);
    else ok('全生成ページに canonical あり');

    const noDesc = gen.filter(f => !/name=["']description["']/.test(fs.readFileSync(f, 'utf8')));
    if (noDesc.length) ng(`meta description欠落 ${noDesc.length}件`);
    else ok('全生成ページに description あり');
  }
}

// ---------------------------------------------------------------- 7
head('7. ブランチ名');
{
  let branch = '';
  try {
    branch = require('child_process')
      .execSync('git rev-parse --abbrev-ref HEAD', { cwd: REPO, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
  } catch { /* gitが無い環境 */ }

  // Actionsのcheckoutはdetached HEADになるため、実ブランチ名を環境変数から取る。
  // pull_requestではGITHUB_REF_NAMEが「<PR番号>/merge」になるので、元ブランチのHEAD_REFを優先する。
  if (branch === 'HEAD') branch = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || branch;

  const RESERVED = ['main', 'master', 'gh-pages', 'HEAD'];
  // cms/* はCMS公開Workflowが機械的に作る運用ブランチで、人の命名規則の対象外。
  const MACHINE = /^cms\//;
  const PATTERN = /^(feat|fix|chore|content|refactor)\/((?:p\d+(?:-\d+)?|g\d+))-[a-z0-9-]+$/;

  if (!branch) sk('ブランチを取得できない');
  else if (branch === 'HEAD') sk('detached HEAD のためブランチ名を判定しない');
  else if (MACHINE.test(branch)) ok(`CMS公開ブランチ ${branch}`);
  else if (RESERVED.includes(branch)) {
    wn(`${branch} で作業している。作業ブランチを切ること（docs/branch-naming.md）`);
  } else if (!PATTERN.test(branch)) {
    wn(`ブランチ名が規則に合わない: ${branch}`
      + '  期待: <type>/<タスクID>-<slug>  例 feat/p6-1-monster-detail-pages');
  } else ok(`ブランチ名 ${branch}`);
}

// ---------------------------------------------------------------- 8
head('8. 秘密情報');
{
  const cmsRelativeDir = '_cms';
  const cmsDir = path.join(REPO, cmsRelativeDir);
  const gasRelativeDir = '_cms/gas';
  const gasDir = path.join(REPO, gasRelativeDir);
  const gasManifestRelative = `${gasRelativeDir}/manifest.json`;
  const jekyllConfigs = ['_config.yml', '_config.yaml'].filter(exists);
  const githubTokenPatterns = [
    { name: 'classic PAT', regex: /\bghp_[A-Za-z0-9]{20,}\b/ },
    { name: 'fine-grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { name: 'OAuth token', regex: /\bgho_[A-Za-z0-9]{20,}\b/ },
    { name: 'user token', regex: /\bghu_[A-Za-z0-9]{20,}\b/ },
    { name: 'installation token', regex: /\bghs_[A-Za-z0-9]{20,}\b/ },
    { name: 'refresh token', regex: /\bghr_[A-Za-z0-9]{20,}\b/ },
  ];
  const tokenHits = [];

  const scanGitHubTokens = p => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const fp = path.join(p, e.name);
      if (e.isDirectory()) {
        scanGitHubTokens(fp);
        continue;
      }
      if (!e.isFile()) continue;

      const lines = fs.readFileSync(fp, 'utf8').split(/\r?\n/);
      lines.forEach((line, index) => {
        for (const pattern of githubTokenPatterns) {
          if (pattern.regex.test(line)) {
            tokenHits.push({
              file: path.relative(REPO, fp).replace(/\\/g, '/'),
              line: index + 1,
            });
          }
        }
      });
    }
  };

  if (!fs.existsSync(gasDir)) {
    ng(`GitHubトークン検査対象の ${gasRelativeDir} がない`);
  } else {
    try {
      if (!exists(gasManifestRelative)) throw new Error(`${gasManifestRelative} がない`);
      const manifest = JSON.parse(read(gasManifestRelative));
      if (!Array.isArray(manifest.files) || !manifest.files.length) {
        throw new Error('manifest.json の files が空、または配列ではない');
      }
      const invalidNames = manifest.files.filter(file => typeof file !== 'string'
        || !/^[A-Za-z0-9_.-]+$/.test(file) || file === 'manifest.json');
      const duplicateNames = manifest.files.filter((file, index) => manifest.files.indexOf(file) !== index);
      const missingFiles = manifest.files.filter(file => !fs.existsSync(path.join(gasDir, file)));
      const actualFiles = fs.readdirSync(gasDir, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name !== 'manifest.json')
        .map(entry => entry.name)
        .sort();
      const unexpectedFiles = actualFiles.filter(file => !manifest.files.includes(file));
      const unexpectedDirectories = fs.readdirSync(gasDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name);
      if (invalidNames.length || duplicateNames.length || missingFiles.length
          || unexpectedFiles.length || unexpectedDirectories.length) {
        throw new Error(`不正名 ${invalidNames.join(', ') || '0'} / 重複 ${duplicateNames.join(', ') || '0'} / `
          + `欠落 ${missingFiles.join(', ') || '0'} / 余剰 ${unexpectedFiles.concat(unexpectedDirectories).join(', ') || '0'}`);
      }
      ok(`GAS manifestと実ファイルが完全一致（${manifest.files.length}ファイル）`);
    } catch (error) {
      ng(`GAS manifest検査FAIL: ${error.message}`);
    }

    const gasFiles = fs.readdirSync(gasDir).filter(file => file.endsWith('.gs')).sort();
    const gasSources = gasFiles.map(file => ({
      file,
      source: fs.readFileSync(path.join(gasDir, file), 'utf8'),
    }));
    const htmlFiles = fs.readdirSync(gasDir)
      .filter(file => file === 'index.html' || /^ui_.*\.html$/.test(file)).sort();
    const htmlSources = htmlFiles.map(file => ({
      file,
      source: fs.readFileSync(path.join(gasDir, file), 'utf8'),
    }));
    // H-3 検査1: Apps Scriptの単一グローバルスコープで関数名が衝突しない。
    const functions = gasSources.flatMap(item => [...item.source.matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)]
      .map(match => ({ name: match[1], file: item.file })));
    const duplicateFunctions = functions.filter((item, index) => functions
      .findIndex(other => other.name === item.name) !== index);
    if (duplicateFunctions.length) {
      ng(`統合GASで関数名が重複: ${duplicateFunctions.map(item => `${item.name}(${item.file})`).join(', ')}`);
    } else ok(`統合GASの関数名は一意（${functions.length}件）`);

    // H-3 検査2: 行頭varだけをトップレベル宣言として扱う。
    const globalVars = gasSources.flatMap(item => [...item.source.matchAll(/^var\s+([A-Za-z_$][\w$]*)\s*=/gm)]
      .map(match => ({ name: match[1], file: item.file })));
    const duplicateVars = globalVars.filter((item, index) => globalVars
      .findIndex(other => other.name === item.name) !== index);
    if (duplicateVars.length) {
      ng(`統合GASでトップレベルvarが重複: ${duplicateVars.map(item => `${item.name}(${item.file})`).join(', ')}`);
    } else ok(`統合GASのトップレベルvarは一意（${globalVars.length}件）`);

    // H-3 検査3: 動的に組み立てるidは除き、ソース上で確定するidを横断照合する。
    const elementIds = htmlSources.flatMap(item => [...item.source
      .matchAll(/\bid=(?:"([A-Za-z][A-Za-z0-9_:-]*)"|'([A-Za-z][A-Za-z0-9_:-]*)')/g)]
      .map(match => ({ id: match[1] || match[2], file: item.file })));
    const duplicateIds = elementIds.filter((item, index) => elementIds
      .findIndex(other => other.id === item.id) !== index);
    if (duplicateIds.length) {
      ng(`統合UIで要素idが重複: ${duplicateIds.map(item => `${item.id}(${item.file})`).join(', ')}`);
    } else ok(`統合UIの要素idは一意（${elementIds.length}件）`);

    // H-3 検査4: ui_*.htmlの共通callから呼ぶ公開APIがGAS側に存在する。
    const apiFunctions = new Set(functions.filter(item => item.name.startsWith('api_')).map(item => item.name));
    const apiCalls = htmlSources.filter(item => item.file.startsWith('ui_')).flatMap(item => [...item.source
      .matchAll(/\bcall\(\s*['"](api_[A-Za-z_$][\w$]*)['"]/g)]
      .map(match => ({ name: match[1], file: item.file })));
    const undefinedApis = apiCalls.filter(call => !apiFunctions.has(call.name));
    if (undefinedApis.length) {
      ng(`統合UIに未定義API呼び出し: ${undefinedApis.map(call => `${call.name}(${call.file})`).join(', ')}`);
    } else ok(`統合UIのAPI呼び出しは全て定義済み（${new Set(apiCalls.map(call => call.name)).size}件）`);

    const functionSource = name => {
      const item = gasSources.find(candidate => new RegExp(`^function\\s+${name}\\s*\\(`, 'm').test(candidate.source));
      if (!item) return '';
      const start = item.source.search(new RegExp(`^function\\s+${name}\\s*\\(`, 'm'));
      const bodyStart = item.source.indexOf('{', start);
      if (bodyStart < 0) return '';
      let depth = 0;
      for (let index = bodyStart; index < item.source.length; index++) {
        if (item.source[index] === '{') depth++;
        if (item.source[index] === '}') depth--;
        if (depth === 0) return item.source.slice(start, index + 1);
      }
      return '';
    };

    const allowlistFromVerifier = relative => {
      if (!exists(relative)) throw new Error(`${relative} がない`);
      const source = read(relative);
      const textBlock = source.match(/const TEXT_SOURCE_FILES = new Set\(\[([\s\S]*?)\]\);/);
      const imageLiteral = source.match(/^const IMAGE_PATH = (\/(?:\\.|[^/])+\/[a-z]*);$/m);
      if (!textBlock || !imageLiteral) throw new Error(`${relative} の許可リストを解析できない`);
      const fixed = new Set([...textBlock[1].matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1]));
      const parsedLiteral = imageLiteral[1].match(/^\/(.*)\/([a-z]*)$/);
      if (!parsedLiteral) throw new Error(`${relative} の画像許可リストを解析できない`);
      return { fixed, image: new RegExp(parsedLiteral[1], parsedLiteral[2]) };
    };

    const publishPathsFromGas = name => {
      const source = functionSource(name);
      if (!source) throw new Error(`${name} がない`);
      const fixed = new Set([...source.matchAll(/\bpath:\s*'([^']+)'\s*,/g)].map(match => match[1]));
      const dynamicPaths = [...source.matchAll(/\bpath:\s*'([^']+)'\s*\+\s*filename/g)];
      // アシスト画像はP12-20以降、検査済みDrive inventoryを公開関数へ渡す。
      // 画像名の許可正規表現がhelperへ分離されても、実際に呼ばれる検査から送信範囲を導出する。
      const imageValidationSource = /driveImages\.byName/.test(source)
        ? `${source}\n${functionSource('asstDriveImageInventory_')}\n${functionSource('asstValidateDriveImageFile_')}`
        : source;
      const filenamePattern = imageValidationSource.match(/if\s*\(\s*!\/((?:\\.|[^/])+)\/([a-z]*)\.test\(filename\)\)/);
      if (dynamicPaths.length !== 1 || !filenamePattern) {
        throw new Error(`${name} の画像送信パスを解析できない`);
      }
      const prefix = dynamicPaths[0][1];
      const inner = filenamePattern[1].replace(/^\^/, '').replace(/\$$/, '');
      const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { fixed, image: new RegExp(`^${escapedPrefix}${inner}$`, filenamePattern[2]) };
    };

    const pathSetLabel = value => [...value.fixed].sort().concat(`画像 ${value.image}`).join(', ');
    const samePathSet = (actual, allowed) => actual.fixed.size === allowed.fixed.size
      && [...actual.fixed].every(item => allowed.fixed.has(item))
      && actual.image.source === allowed.image.source
      && actual.image.flags === allowed.image.flags;

    // H-3 検査5: bookの環境マーカーと破壊的setupの一回限り鍵。
    const coreSource = gasSources.find(item => item.file === '00_core.gs')?.source || '';
    const setupSource = gasSources.find(item => item.file === '40_setup.gs')?.source || '';
    const bookSource = functionSource('book_');
    const destructiveSetups = [
      'setup3_importMonsterSeed', 'setup3_resetMonsters', 'setup3_importAssistFromMain',
    ];
    const environmentGuarded = /getSheetByName\(SHEET_MEMBERS\)[\s\S]{0,300}getRange\('A1'\)\.getNote\(\)/.test(bookSource)
      && /marker\s*!==\s*expected/.test(bookSource)
      && /ENVIRONMENT は production または rehearsal/.test(coreSource);
    const grantHelper = /function consumeDestructiveGrant_\(/.test(setupSource)
      && /ALLOW_DESTRUCTIVE_SETUP/.test(setupSource)
      && /deleteProperty\('ALLOW_DESTRUCTIVE_SETUP'\)/.test(setupSource);
    const unguardedSetups = destructiveSetups.filter(name => !/consumeDestructiveGrant_\(/.test(functionSource(name)));
    if (!environmentGuarded || !grantHelper || unguardedSetups.length) {
      ng(`統合GASの環境防御が不足（book ${environmentGuarded ? 'OK' : 'NG'} / 鍵 ${grantHelper ? 'OK' : 'NG'} / 鍵なしsetup ${unguardedSetups.join(', ') || '0'}）`);
    } else ok('統合GASはmembers A1環境マーカーと破壊的setupの一回限り鍵を持つ');

    // H-3 検査8: GitHub送信は30_publish.gsだけに置く。
    // P12-17の外部監査は、lMfDB mainを完全SHAへ解決する下記GET URLだけを20_assist.gsで使える。
    const lmfdbMainReadUrl = 'https://api.github.com/repos/futsalife24-bot/lMfDB/git/ref/heads/main';
    const githubOutsidePublish = gasSources.filter(item => item.file !== '30_publish.gs'
      && /api\.github\.com|git\/refs/.test(item.source.replaceAll(lmfdbMainReadUrl, '')));
    const publishSource = gasSources.find(item => item.file === '30_publish.gs')?.source || '';
    const assistAuditSource = gasSources.find(item => item.file === '20_assist.gs')?.source || '';
    const assistHasSingleLmfdbRead = (assistAuditSource.match(new RegExp(lmfdbMainReadUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length === 1;
    if (githubOutsidePublish.length || !assistHasSingleLmfdbRead || !/api\.github\.com/.test(publishSource) || !/git\/refs/.test(publishSource)) {
      ng(`GitHub送信が30_publish.gsへ局在していない: ${githubOutsidePublish.map(item => item.file).join(', ') || '送信実装不足'}`);
    } else ok('GitHub送信は30_publish.gsだけに局在し、lMfDB main解決GETだけを20_assist.gsに許可');

    // H-3 検査6: GASが送る全pathと、trusted main版ゲートの許可リストを完全一致させる。
    let monAllowlist;
    let asstAllowlist;
    try {
      const monPublishPaths = publishPathsFromGas('api_monPublish');
      const asstPublishPaths = publishPathsFromGas('api_asstPublish');
      monAllowlist = allowlistFromVerifier('scripts/verify-cms-source.js');
      asstAllowlist = allowlistFromVerifier('scripts/verify-assist-source.js');
      const monMatches = samePathSet(monPublishPaths, monAllowlist);
      const asstMatches = samePathSet(asstPublishPaths, asstAllowlist);
      if (!monMatches || !asstMatches) {
        ng(`公開送信範囲と許可リストが不一致（monster ${monMatches ? 'OK' : `GAS [${pathSetLabel(monPublishPaths)}] / gate [${pathSetLabel(monAllowlist)}]`} / assist ${asstMatches ? 'OK' : `GAS [${pathSetLabel(asstPublishPaths)}] / gate [${pathSetLabel(asstAllowlist)}]`}）`);
      } else {
        ok(`公開送信範囲と許可リストが完全一致（monster: ${pathSetLabel(monPublishPaths)} / assist: ${pathSetLabel(asstPublishPaths)}）`);
      }
    } catch (error) {
      ng(`公開送信範囲と許可リストの検査FAIL: ${error.message}`);
    }

    // H-3 検査7: 固定path同士、固定pathと画像規則、画像規則同士を分離する。
    try {
      monAllowlist ||= allowlistFromVerifier('scripts/verify-cms-source.js');
      asstAllowlist ||= allowlistFromVerifier('scripts/verify-assist-source.js');
      const overlaps = [...monAllowlist.fixed].filter(item => asstAllowlist.fixed.has(item)
        || asstAllowlist.image.test(item));
      overlaps.push(...[...asstAllowlist.fixed].filter(item => monAllowlist.image.test(item)));
      const monImagePrefix = monAllowlist.image.source.match(/^\^([^\\[]+)/)?.[1] || '';
      const asstImagePrefix = asstAllowlist.image.source.match(/^\^([^\\[]+)/)?.[1] || '';
      if (monImagePrefix && monImagePrefix === asstImagePrefix) overlaps.push(`画像 ${monAllowlist.image}`);
      if (overlaps.length) {
        ng(`モンスターとアシストの許可リストが重複: ${[...new Set(overlaps)].join(', ')}`);
      } else {
        ok('モンスターとアシストの許可リストは互いに素');
      }
    } catch (error) {
      ng(`許可リスト分離の検査FAIL: ${error.message}`);
    }

    // H-3 検査9: sitemap.xmlを生成する2経路は同じgroupで直列実行する。
    try {
      const concurrency = relative => {
        if (!exists(relative)) throw new Error(`${relative} がない`);
        const block = read(relative).match(/^concurrency:\s*\n((?:^[ \t]+.*\n?)*)/m)?.[1] || '';
        const group = block.match(/^\s+group:\s*([^\s#]+)\s*$/m)?.[1] || '';
        const cancel = block.match(/^\s+cancel-in-progress:\s*(true|false)\s*$/m)?.[1] || '';
        if (!group || !cancel) throw new Error(`${relative} のconcurrency設定を解析できない`);
        return { group, cancel };
      };
      const monsterWorkflow = concurrency('.github/workflows/cms-publish.yml');
      const assistWorkflow = concurrency('.github/workflows/cms-assist-publish.yml');
      if (monsterWorkflow.group !== assistWorkflow.group
          || monsterWorkflow.cancel === 'true' || assistWorkflow.cancel === 'true') {
        ng(`CMS Workflowのconcurrencyが不正（monster group=${monsterWorkflow.group} cancel=${monsterWorkflow.cancel} / assist group=${assistWorkflow.group} cancel=${assistWorkflow.cancel}）`);
      } else {
        ok(`CMS Workflowはconcurrency group=${monsterWorkflow.group} / cancel-in-progress=falseで直列化`);
      }
    } catch (error) {
      ng(`CMS Workflowのconcurrency検査FAIL: ${error.message}`);
    }

    // H-3 検査10: データ行を消す処理は40_setup.gsだけに置く。
    const destructiveOutsideSetup = gasSources.filter(item => item.file !== '40_setup.gs'
      && /setRows_|deleteRows\s*\(|clearContent\s*\(/i.test(item.source));
    if (destructiveOutsideSetup.length) {
      ng(`破壊的setup処理が40_setup.gs以外にある: ${destructiveOutsideSetup.map(item => item.file).join(', ')}`);
    } else ok('setRows_ / deleteRows / clearContentは40_setup.gsだけに局在');

    // 段階7の本番deployment切替後、統合CMSのexportは ['ライ徹CMS'] を出す。
    // 移行は完了したので単値。3ファイルの混在は常にFAIL。
    const allowedGeneratedFrom = [
      ['ライ徹CMS'],
    ];
    const generatedFromFiles = [
      'src/data/assist-cards.json',
      'src/data/assist-effects.json',
      'src/data/assist-abilities.json',
    ];
    const generatedFromStates = generatedFromFiles.map(file => {
      try {
        const value = JSON.parse(read(file)).generatedFrom;
        return { file, serialized: JSON.stringify(value), display: JSON.stringify(value) ?? '<missing>' };
      } catch {
        return { file, serialized: null, display: '<read/parse error>' };
      }
    });
    const allowedGeneratedFromValues = allowedGeneratedFrom.map(value => JSON.stringify(value));
    const allGeneratedFromAllowed = generatedFromStates.every(state =>
      allowedGeneratedFromValues.includes(state.serialized));
    const allGeneratedFromMatch = new Set(generatedFromStates.map(state => state.serialized)).size === 1;
    const assistSource = gasSources.find(item => item.file === '20_assist.gs')?.source || '';
    const unifiedGeneratedFromCount = (assistSource.match(/generatedFrom:\s*\['ライ徹CMS'\]/g) || []).length;
    if (!allGeneratedFromAllowed || !allGeneratedFromMatch || unifiedGeneratedFromCount !== 3) {
      const generatedFromDetails = generatedFromStates
        .map(state => `${state.file}=${state.display}`).join(' / ');
      ng(`generatedFromが想定外（3DB ${generatedFromDetails} / 統合source ${unifiedGeneratedFromCount}/3）`);
    } else ok('3DBと統合exportのgeneratedFromは想定値');

    // H-3 検査12: cardStatusをシートに持たず、効果件数からstatusを導出する。
    const buildDocumentsSource = functionSource('asstBuildDocuments_');
    const hasCardStatusHeader = /ASST_HEADERS\[ASST_SHEET_EFFECTS\][\s\S]{0,300}cardStatus/.test(assistSource);
    const derivesStatus = /group\.status\s*=\s*group\.effects\.length\s*\?\s*['"]verified['"]\s*:\s*['"]draft['"]/.test(buildDocumentsSource);
    if (hasCardStatusHeader || !derivesStatus) {
      ng(`cardStatus列またはstatus導出が不正（列 ${hasCardStatusHeader ? 'あり' : 'なし'} / 導出 ${derivesStatus ? 'あり' : 'なし'}）`);
    } else ok('assist_effectsにcardStatus列がなく、effects.lengthからstatusを導出');

    // H-3 検査13: シェルのタブ対応表と実在するdomain-panelを双方向で照合する。
    const indexSource = htmlSources.find(item => item.file === 'index.html')?.source || '';
    const panelMapBlock = indexSource.match(/\bvar\s+APP_PANEL_IDS\s*=\s*\{([\s\S]*?)\}\s*;/)?.[1] || '';
    const panelMapEntries = [...panelMapBlock.matchAll(/(?:^|,)\s*(?:([A-Za-z_$][\w$]*)|['"]([^'"]+)['"])\s*:\s*['"]([^'"]+)['"]/g)]
      .map(match => ({ tab: match[1] || match[2], panelId: match[3] }));
    const panelMapValues = new Set(panelMapEntries.map(entry => entry.panelId));
    const appOpenTabSource = indexSource.match(/function\s+appOpenTab\s*\([^)]*\)\s*\{([^\n]*)\}/)?.[1] || '';
    const usesPanelMap = /APP_PANEL_IDS\s*\[\s*name\s*\]/.test(appOpenTabSource)
      && !/name\s*\+\s*['"]_root['"]/.test(appOpenTabSource);
    const domainPanelIds = htmlSources.filter(item => item.file.startsWith('ui_')).flatMap(item => [...item.source.matchAll(/<([A-Za-z][\w:-]*)\b([^>]*)>/g)]
      .map(match => match[2])
      .filter(attributes => /\bclass\s*=\s*(["'])[^"']*\bdomain-panel\b[^"']*\1/.test(attributes))
      .map(attributes => attributes.match(/\bid\s*=\s*(["'])([^"']+)\1/)?.[2])
      .filter(Boolean));
    const allElementIds = new Set(elementIds.map(item => item.id));
    const missingPanelIds = [...panelMapValues].filter(panelId => !allElementIds.has(panelId));
    const unreachablePanelIds = [...new Set(domainPanelIds)].filter(panelId => !panelMapValues.has(panelId));
    if (!panelMapEntries.length || !usesPanelMap || missingPanelIds.length || unreachablePanelIds.length) {
      ng(`タブとパネルの対応が不正（対応表 ${panelMapEntries.length ? panelMapEntries.map(entry => `${entry.tab}->${entry.panelId}`).join(', ') : '解析不能'} / 対応表の使用 ${usesPanelMap ? 'OK' : 'NG'} / 実在しないID ${missingPanelIds.join(', ') || '0'} / 到達不能パネル ${unreachablePanelIds.join(', ') || '0'}）`);
    } else {
      ok(`タブとパネルの対応は双方向一致（${panelMapEntries.map(entry => `${entry.tab}->${entry.panelId}`).join(', ')}）`);
    }

    // H-3 検査14: ドメイン用CSSの裸タグ指定がシェルの同名タグへ波及するのを防ぐ。
    const commonSource = htmlSources.find(item => item.file === 'ui_common.html')?.source || '';
    const styleBlocks = [...commonSource.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
      .map(match => match[1].replace(/\/\*[\s\S]*?\*\//g, ''));
    const bareTagSelectors = new Set();
    styleBlocks.forEach(css => {
      let segmentStart = 0;
      for (let index = 0; index < css.length; index++) {
        const char = css[index];
        if (char === '{') {
          const prelude = css.slice(segmentStart, index).trim();
          if (!prelude.startsWith('@')) {
            prelude.split(',').map(selector => selector.trim())
              .filter(selector => /^[a-z][a-z0-9-]*$/i.test(selector))
              .forEach(selector => bareTagSelectors.add(selector.toLowerCase()));
          }
          segmentStart = index + 1;
        } else if (char === ';' || char === '}') {
          segmentStart = index + 1;
        }
      }
    });
    const shellTags = new Set([...indexSource.matchAll(/<([a-z][a-z0-9-]*)\b/gi)]
      .map(match => match[1].toLowerCase()));
    // body / button / header は統合画面全体の土台・操作部品・共通ヘッダーを意図した全体指定。
    const allowedShellBareTags = new Set(['body', 'button', 'header']);
    const unsafeShellBareTags = [...bareTagSelectors]
      .filter(tag => shellTags.has(tag) && !allowedShellBareTags.has(tag)).sort();
    if (unsafeShellBareTags.length) {
      ng(`ui_common.htmlの裸タグセレクタがシェルへ波及: ${unsafeShellBareTags.join(', ')}`);
    } else {
      ok(`ui_common.htmlの裸タグセレクタとシェルの重複は許可済みのみ（${[...bareTagSelectors].filter(tag => shellTags.has(tag)).sort().join(', ') || '0'}）`);
    }

    // H-3 検査15: シェル通知を追加しても、ドメイン内のその場表示を失わせない。
    const shellAlert = indexSource.match(/<([A-Za-z][\w:-]*)\b([^>]*)\bid\s*=\s*(["'])app_toast\3([^>]*)>/i);
    const hasShellAlert = !!shellAlert && /\brole\s*=\s*(["'])alert\1/i.test(`${shellAlert[2]} ${shellAlert[4]}`);
    const showSource = commonSource.match(/function\s+show\s*\([^)]*\)\s*\{([^\n]*)\}/)?.[1] || '';
    const writesShellAlert = /\bel\(\s*['"]app_toast['"]\s*\)/.test(showSource)
      && /toast\.textContent\s*=/.test(showSource);
    const writesActivePanel = /document\.querySelector\([^)]*\.domain-panel\.active[^)]*\)/.test(showSource)
      && /target\.textContent\s*=/.test(showSource);
    const notificationIssues = [];
    if (!hasShellAlert) notificationIssues.push('index.htmlにrole="alert"のapp_toastがない');
    if (!writesShellAlert) notificationIssues.push('show()がapp_toastへ書き込んでいない');
    if (!writesActivePanel) notificationIssues.push('show()が.domain-panel.activeへ書き込んでいない');
    if (notificationIssues.length) {
      ng(`利用者への通知経路が不正: ${notificationIssues.join(' / ')}`);
    } else {
      ok('show()はapp_toastと.domain-panel.activeの両方へ通知');
    }

    // H-3 検査16: ヘッダを定義した *_log シートにはappendRowへ到達する書込経路を必須とする。
    const allGasSource = gasSources.map(item => item.source).join('\n');
    const sheetConstants = new Map([...allGasSource.matchAll(/^var\s+([A-Z][A-Z0-9_]*)\s*=\s*['"]([^'"]+)['"]\s*;/gm)]
      .map(match => [match[1], match[2]]));
    const headerSheetConstants = [...allGasSource.matchAll(/^(?:CORE|MON|ASST)_HEADERS\[([A-Z][A-Z0-9_]*)\]\s*=/gm)]
      .map(match => match[1]);
    const logSheetConstants = [...new Set(headerSheetConstants)]
      .filter(name => String(sheetConstants.get(name) || '').endsWith('_log')).sort();
    const functionNames = functions.map(item => item.name);
    const callsFrom = name => functionNames.filter(called => called !== name
      && new RegExp(`\\b${called}\\s*\\(`).test(functionSource(name)));
    const reachesAppendRow = (name, visited) => {
      if (visited.has(name)) return false;
      visited.add(name);
      const source = functionSource(name);
      if (/\.appendRow\s*\(/.test(source)) return true;
      return callsFrom(name).some(called => reachesAppendRow(called, visited));
    };
    const missingLogWriters = logSheetConstants.filter(constant => {
      const entryPoints = functionNames.filter(name => functionSource(name).includes(constant));
      return !entryPoints.some(name => reachesAppendRow(name, new Set()));
    });
    const monPublishSource = functionSource('api_monPublish');
    const asstPublishApiSource = functionSource('api_asstPublish');
    const publishSendIssues = [];
    if (!/\b(?:monPublishLog_|publishLog_)\s*\([\s\S]{0,200}?'送信済み'/.test(monPublishSource)) {
      publishSendIssues.push('api_monPublish');
    }
    if (!/publishLog_\s*\(\s*ASST_SHEET_PUBLISH_LOG\s*,[\s\S]{0,200}?'送信済み'/.test(asstPublishApiSource)) {
      publishSendIssues.push('api_asstPublish');
    }
    if (logSheetConstants.length !== 4 || missingLogWriters.length || publishSendIssues.length) {
      ng(`ヘッダ定義済みログシートの書込経路が不正（対象 ${logSheetConstants.length}: ${logSheetConstants.join(', ') || '0'} / 書き手なし ${missingLogWriters.join(', ') || '0'} / 公開送信記録なし ${publishSendIssues.join(', ') || '0'}）`);
    } else {
      ok(`ヘッダ定義済みログシート4件にappendRowへの書込経路あり（${logSheetConstants.join(', ')}）`);
    }

    // H-3 検査17: モンスターとアシストの公開ログ・状態確認は同じ共用実装を通す。
    const sharedPublishIssues = [];
    const sharedPublishFunctions = [
      'publishLog_', 'publishLogRows_', 'recordedPublishResult_', 'sentPublishUser_',
      'latestPublishSha_', 'cmsPublishRun_', 'publishStatus_',
    ];
    sharedPublishFunctions.forEach(name => {
      if (!functionSource(name)) sharedPublishIssues.push(`${name}なし`);
    });
    const monWrapperCalls = {
      monPublishLog_: 'publishLog_',
      monPublishLogRows_: 'publishLogRows_',
      monRecordedPublishResult_: 'recordedPublishResult_',
      monSentPublishUser_: 'sentPublishUser_',
      monLatestPublishSha_: 'latestPublishSha_',
      monCmsPublishRun_: 'cmsPublishRun_',
      monPublishStatus_: 'publishStatus_',
    };
    Object.entries(monWrapperCalls).forEach(([wrapper, shared]) => {
      const source = functionSource(wrapper);
      if (!source || !new RegExp(`\\b${shared}\\s*\\(`).test(source)) {
        sharedPublishIssues.push(`${wrapper}->${shared}`);
      }
    });
    const monStatusWrapper = functionSource('monPublishStatus_');
    if (!/logSheet:\s*MON_SHEET_PUBLISH_LOG/.test(monStatusWrapper)
        || !/workflow:\s*['"]cms-publish\.yml['"]/.test(monStatusWrapper)
        || !/branch:\s*GITHUB_MON_PUBLISH_BRANCH/.test(monStatusWrapper)
        || !/onResult:\s*function/.test(monStatusWrapper)) {
      sharedPublishIssues.push('monPublishStatus_ config');
    }
    ['api_asstPublishStatus', 'api_asstLatestPublishStatus'].forEach(name => {
      const source = functionSource(name);
      if (!/\bpublishStatus_\s*\(/.test(source)
          || !/logSheet:\s*ASST_SHEET_PUBLISH_LOG/.test(source)
          || !/workflow:\s*['"]cms-assist-publish\.yml['"]/.test(source)
          || !/branch:\s*GITHUB_ASST_PUBLISH_BRANCH/.test(source)
          || /onResult\s*:/.test(source)) {
        sharedPublishIssues.push(`${name}->publishStatus_`);
      }
    });
    if (sharedPublishIssues.length) {
      ng(`公開ログ・状態確認の共用実装が不正: ${sharedPublishIssues.join(', ')}`);
    } else {
      ok('モンスターとアシストは同じ公開ログ・状態確認実装を使用');
    }
  }

  if (!fs.existsSync(cmsDir)) {
    ng(`GitHubトークン検査対象の ${cmsRelativeDir} がない`);
  } else {
    scanGitHubTokens(cmsDir);
    if (tokenHits.length) {
      ng('GitHubトークンらしき文字列がある: '
        + tokenHits.map(hit => `${hit.file}:${hit.line}`).join(', '));
    } else {
      ok(`${cmsRelativeDir} 配下にGitHubトークンらしき文字列なし`);
    }
  }

  const exposesGasSource = exists('.nojekyll')
    || jekyllConfigs.some(config => /(?:^|[\s'"\/-])_cms(?:[\s'"\/]|$)/m.test(read(config)));
  if (exposesGasSource) {
    ng('_cmsを公開しうる.nojekyllまたはJekyll設定がある');
  } else {
    ok('_cmsはJekyll公開対象外（.nojekyll・include設定なし）');
  }

  const hits = [];
  const walk = p => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '_work') continue;
      const fp = path.join(p, e.name);
      if (e.isDirectory()) walk(fp);
      else if (/\.(html|js)$/.test(e.name)) {
        const t = fs.readFileSync(fp, 'utf8');
        if (/EDIT_PASSWORD\s*=\s*['"]/.test(t)) hits.push(path.relative(REPO, fp));
      }
    }
  };
  walk(REPO);
  if (hits.length) ng(`平文パスワードが存在: ${hits.join(', ')}`);
  else ok('平文パスワードなし');

  const formerClientWriteFiles = [
    'ability-match.html',
    'admin.html',
    'assist-effect-import.html',
    'assist-effect-input.html',
    'cards/card.html',
    'monster-match.html',
    'monsters/monster.html',
  ];
  const clientWriteIssues = [];
  for (const file of formerClientWriteFiles) {
    if (!exists(file)) {
      clientWriteIssues.push(`${file}: ファイル欠落`);
      continue;
    }
    const source = read(file);
    if (/<input[^>]+type=["']password["']/i.test(source)
        || /\bprompt\s*\([^)]*パスワード/i.test(source)) {
      clientWriteIssues.push(`${file}: クライアント側認証UI`);
    }
    if (/\.(?:set|add|update)\s*\(\s*\{|\.delete\s*\(\s*\)/.test(source)) {
      clientWriteIssues.push(`${file}: クライアント側write API`);
    }
    if (/onclick=["'][^"']*(?:startEdit|startExplEdit|startFormEdit|save|deleteComment|toggleAdmin|submitComment|startImport|scheduleSave)/i.test(source)) {
      clientWriteIssues.push(`${file}: 書込・削除UI`);
    }
  }
  if (clientWriteIssues.length) {
    ng(`旧クライアント管理機能が残っている: ${clientWriteIssues.join(', ')}`);
  } else {
    ok('既知7ファイルにクライアント側認証・write API・書込削除UIなし');
  }

  const protectedTestWorkflow = '.github/workflows/cms-protected-test.yml';
  if (!exists(protectedTestWorkflow)) {
    ng(`${protectedTestWorkflow} がない`);
  } else {
    const workflow = read(protectedTestWorkflow);
    const unsafeTargets = [
      /HEAD:main/,
      /refs\/heads\/main/,
      /--base\s+["']?main\b/,
      /TEST_BASE_BRANCH:\s*main\b/,
    ];
    const requiredMarkers = [
      /workflow_dispatch:/,
      /TEST_BASE_BRANCH:\s*cms\/protected-test/,
      /secrets\.CMS_PROTECTED_TEST_TOKEN/,
      /permissions:\s*\n\s*contents:\s*read\s*\n\s*pull-requests:\s*read/,
      /direct-push-rejection/,
      /cms-pr/,
      /normal-pr/,
      /revert-pr/,
    ];
    if (unsafeTargets.some(pattern => pattern.test(workflow))) {
      ng(`${protectedTestWorkflow} がmainを更新対象にしている`);
    } else if (requiredMarkers.some(pattern => !pattern.test(workflow))) {
      ng(`${protectedTestWorkflow} のtest専用ゲートが不足している`);
    } else if (/CMS_PUBLISH_TOKEN|CMS_APP_ID|CMS_APP_PRIVATE_KEY/.test(workflow)) {
      ng(`${protectedTestWorkflow} が本番CMS tokenを参照している`);
    } else {
      ok('CMS保護test Workflowは専用branch・専用tokenだけを使用');
    }
  }
}

// ---------------------------------------------------------------- 9
head('9. 生成ページのインデックス制御');
if (!exists('sitemap.xml')) sk('sitemap.xml がない');
else {
  const generated = [];
  const monstersDir = path.join(REPO, 'monsters');
  const walk = p => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const fp = path.join(p, e.name);
      if (e.isDirectory()) walk(fp);
      else if (e.name.endsWith('.html') && e.name !== 'monster.html') generated.push(fp);
    }
  };
  if (fs.existsSync(monstersDir)) walk(monstersDir);
  if (exists('src/data/assist-cards.json')) {
    try {
      const assistCards = JSON.parse(read('src/data/assist-cards.json')).cards || [];
      for (const card of assistCards) {
        const file = path.join(REPO, 'cards', `${card.cardId}.html`);
        if (fs.existsSync(file)) generated.push(file);
      }
    } catch { /* DB自体の詳細なエラーはセクション11で報告する */ }
  }

  const sitemapPaths = new Set([...read('sitemap.xml').matchAll(/<loc>https?:\/\/[^/]+\/(.*?)<\/loc>/g)]
    .map(match => match[1].endsWith('/') ? match[1] + 'index.html' : match[1]));
  const indexed = [];
  const noindexed = [];
  const missingNoindex = [];
  const robotsInSitemap = [];
  const adsOnNoindex = [];

  for (const file of generated) {
    const relative = path.relative(REPO, file).replace(/\\/g, '/');
    const html = fs.readFileSync(file, 'utf8');
    const inSitemap = sitemapPaths.has(relative);
    const hasRobots = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i.test(html);
    const hasNoindexFollow = /<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["']noindex,follow["'])[^>]*>/i.test(html);

    if (inSitemap) {
      indexed.push(relative);
      if (hasRobots) robotsInSitemap.push(relative);
    } else {
      noindexed.push(relative);
      if (!hasNoindexFollow) missingNoindex.push(relative);
      if (/adsbygoogle/i.test(html)) adsOnNoindex.push(relative);
    }
  }

  if (missingNoindex.length) {
    ng(`sitemap非掲載で noindex,follow が無い ${missingNoindex.length}件: ${missingNoindex.slice(0, 5).join(', ')}`);
  } else ok(`sitemap非掲載ページ ${noindexed.length}件すべて noindex,follow`);

  if (robotsInSitemap.length) {
    ng(`sitemap掲載済みで robots メタがある ${robotsInSitemap.length}件: ${robotsInSitemap.slice(0, 5).join(', ')}`);
  } else ok(`sitemap掲載ページ ${indexed.length}件に robots メタなし`);

  if (adsOnNoindex.length) {
    ng(`noindex ページに adsbygoogle がある ${adsOnNoindex.length}件: ${adsOnNoindex.slice(0, 5).join(', ')}`);
  } else ok(`noindex ページ ${noindexed.length}件に adsbygoogle なし`);

  const visibleChars = html => {
    const withoutInvisible = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    const body = withoutInvisible.match(/<body[\s\S]*?<\/body>/i);
    return (body ? body[0] : withoutInvisible)
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, '')
      .length;
  };
  const indexedDetails = indexed.filter(relative => /\/\d{4}\.html$/.test(relative));
  const measuredDetails = indexedDetails.map(relative => ({
    relative,
    count: visibleChars(read(relative)),
  }));
  const thinIndexedDetails = measuredDetails.filter(detail => detail.count < 800);

  if (!measuredDetails.length) {
    ng('sitemap.xml にインデックス対象の詳細ページがない');
  } else if (thinIndexedDetails.length) {
    ng(`sitemap掲載詳細ページに可視800字未満が ${thinIndexedDetails.length}件: `
      + thinIndexedDetails.slice(0, 5)
        .map(detail => `${detail.relative}（${detail.count}字）`)
        .join(', '));
  } else {
    const minimum = Math.min(...measuredDetails.map(detail => detail.count));
    ok(`インデックス対象${measuredDetails.length}件すべて可視800字以上（最小 ${minimum}字）`);
  }

  // 9-4b. 詳細ページのインデックス条件（2026-09-27・build-spec 3-1）：
  // 解説があって可視1000字以上、または基礎データあり。「相性のいいアシスト能力」の字数だけでは昇格させない
  try {
    const editorialRaw = JSON.parse(read('src/data/monsters-editorial.json')).monsters;
    const editorialList = Array.isArray(editorialRaw) ? editorialRaw : Object.values(editorialRaw);
    const withExplanation = new Set(editorialList.filter(entry => String(entry.explanation || '').trim()).map(entry => entry.id));
    const withBasics = new Set(exists('src/data/monster-basics.json') ? JSON.parse(read('src/data/monster-basics.json')).monsters.map(entry => entry.id) : []);
    const idsJson = JSON.parse(read('src/data/monster-ids.json'));
    const wrongGate = [];
    for (const monster of idsJson.monsters) {
      const relative = monster.url.replace(/^\//, '');
      if (!exists(relative)) continue;
      const count = visibleChars(read(relative));
      const expected = count >= 800 && ((withExplanation.has(monster.id) && count >= 1000) || withBasics.has(monster.id));
      if (expected !== sitemapPaths.has(relative)) wrongGate.push(`${monster.id}（${count}字・解説${withExplanation.has(monster.id) ? 'あり' : 'なし'}・基礎${withBasics.has(monster.id) ? 'あり' : 'なし'}）`);
    }
    if (wrongGate.length) ng(`詳細ページのインデックス条件と sitemap が不一致 ${wrongGate.length}件: ${wrongGate.slice(0, 5).join(', ')}`);
    else ok('詳細ページのインデックスは「解説あり＋可視1000字以上、または基礎データあり」と一致');
  } catch (error) { ng(`詳細ページのインデックス条件の照合に失敗: ${error.message}`); }

  // 9-5. 公開HTMLに旧URLへのリンクが残っていないこと
  const htmlFiles = [];
  const walkHtml = p => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '_work') continue;
      const fp = path.join(p, e.name);
      if (e.isDirectory()) walkHtml(fp);
      else if (e.name.endsWith('.html')) htmlFiles.push(fp);
    }
  };
  walkHtml(REPO);
  const oldUrlLinks = htmlFiles.filter(file => {
    const relative = path.relative(REPO, file).replace(/\\/g, '/');
    return relative !== 'monsters/monster.html'
      && /monster\.html\?id=/.test(fs.readFileSync(file, 'utf8'));
  });
  if (oldUrlLinks.length) {
    ng('monster.html' + `?id= へのリンクが残っている: ${oldUrlLinks.map(file => path.relative(REPO, file)).join(', ')}`);
  } else ok('monster.html' + '?id= へのリンクなし');

  // 9-6. 旧URL転送マップの件数・対応先・実在を検査
  if (!exists('src/data/monster-ids.json') || !exists('monsters/redirect-map.js')) {
    ng('monster-ids.json または monsters/redirect-map.js がない');
  } else {
    try {
      // 準備中（monsters-editorial.json の hidden: true）の体は詳細ページが無いので転送対象外
      const hiddenIds = new Set(Object.values(JSON.parse(read('src/data/monsters-editorial.json')).monsters)
        .filter(entry => entry.hidden === true).map(entry => entry.id));
      const ids = JSON.parse(read('src/data/monster-ids.json')).monsters.filter(monster => !hiddenIds.has(monster.id));
      const source = read('monsters/redirect-map.js');
      const objectMatch = source.match(/window\.LMF_REDIRECT_MAP\s*=\s*(\{[\s\S]*\})\s*;/);
      if (!objectMatch) throw new Error('window.LMF_REDIRECT_MAP を解析できない');
      const redirectMap = JSON.parse(objectMatch[1]);
      const expected = new Map(ids.map(monster => [
        String(monster.arrayIndex),
        monster.url.replace(/^\/monsters\//, ''),
      ]));
      const keys = Object.keys(redirectMap);
      const missingKeys = [...expected.keys()].filter(key => !Object.prototype.hasOwnProperty.call(redirectMap, key));
      const unexpectedKeys = keys.filter(key => !expected.has(key));
      const wrongTargets = keys.filter(key => expected.has(key) && redirectMap[key] !== expected.get(key));
      const missingTargets = keys.filter(key => {
        return !fs.existsSync(path.join(REPO, 'monsters', redirectMap[key]));
      });
      if (keys.length !== ids.length || missingKeys.length || unexpectedKeys.length
          || wrongTargets.length || missingTargets.length) {
        ng(`redirect-map.js が不正（マップ${keys.length}件 / ID${ids.length}件 / キー欠落${missingKeys.length}件 / 余分${unexpectedKeys.length}件 / 転送先不一致${wrongTargets.length}件 / ファイル欠落${missingTargets.length}件）`);
      } else ok(`redirect-map.js ${ids.length}件すべて転送先が存在`);
    } catch (error) {
      ng(`redirect-map.js の検査に失敗: ${error.message}`);
    }
  }
}

// ---------------------------------------------------------------- 10
head('10. 能力画像の割当');
if (!exists('src/data/card-ability-assignments.json')) {
  ng('card-ability-assignments.json がない');
} else {
  try {
    const assignmentData = JSON.parse(read('src/data/card-ability-assignments.json'));
    const cardIds = new Set(
      [...read('cards/cards-data.js').matchAll(/^\s*'([^']+)'\s*:/gm)].map(match => match[1]),
    );
    const assignmentEntries = Object.entries(assignmentData.assignments || {});
    const unknownCardIds = assignmentEntries
      .map(([cardId]) => cardId)
      .filter(cardId => !cardIds.has(cardId));
    if (unknownCardIds.length) {
      ng(`能力画像割当に cards-data.js に無いcardIdがある: ${unknownCardIds.join(', ')}`);
    } else {
      ok(`能力画像割当の全cardIdが cards-data.js に実在（${assignmentEntries.length}件）`);
    }

    const referencedImages = [...new Set(assignmentEntries.flatMap(([, filenames]) => filenames))];
    const missingImages = referencedImages
      .filter(filename => !exists(`assist-abilities/${filename}`));
    if (missingImages.length) {
      ng(`能力画像割当に存在しない画像参照がある: ${missingImages.join(', ')}`);
    } else {
      ok(`能力画像割当の全参照画像が assist-abilities/ に実在（${referencedImages.length}種）`);
    }
  } catch (error) {
    ng(`card-ability-assignments.json の検査に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 11
head('11. アシストカードDB');
if (!exists('src/data/assist-cards.json')) {
  ng('assist-cards.json がない');
} else {
  try {
    const database = JSON.parse(read('src/data/assist-cards.json'));
    const cards = Array.isArray(database.cards) ? database.cards : [];
    const sourceIds = [...read('cards/cards-data.js').matchAll(/^\s*'([^']+)'\s*:/gm)]
      .map(match => match[1]);
    const databaseIds = cards.map(card => card.cardId);
    const databaseIdSet = new Set(databaseIds);
    const missingIds = sourceIds.filter(cardId => !databaseIdSet.has(cardId));
    const duplicateIds = databaseIds.filter((cardId, index) => databaseIds.indexOf(cardId) !== index);

    if (missingIds.length || duplicateIds.length) {
      ng(`assist-cards.jsonがcards-data.jsの互換IDを包含していません（DB ${cards.length}件 / 互換入力 ${sourceIds.length}件 / 欠落 ${missingIds.length}件 / 重複 ${duplicateIds.length}件）`);
    } else {
      ok(`assist-cards.jsonがcards-data.jsの互換IDを全件包含（DB ${cards.length}件 / 互換入力 ${sourceIds.length}件 / CMS追加 ${cards.length - sourceIds.length}件）`);
    }

    // 旧形式は手入力の3セグメント、新形式はCMSが自動採番するc<4桁連番>-<レアリティ>。
    const cardIdPattern = /^(?:[a-z][a-z0-9]*-(?:MR|SSR)-[a-z0-9]+|c[0-9]{4}-(?:MR|SSR))$/;
    const invalidCardIds = databaseIds.filter(cardId => !cardIdPattern.test(cardId));
    if (invalidCardIds.length) {
      ng(`assist-cards.jsonのcardId書式が不正: ${invalidCardIds.slice(0, 5).join(', ')}`);
    } else {
      ok(`assist-cards.jsonの全cardIdが許可書式（${databaseIds.length}件）`);
    }

    const serialPattern = /^c([0-9]{4})-(?:MR|SSR)$/;
    const serialRarityMismatch = cards.filter(card => {
      const match = serialPattern.exec(card.cardId);
      return match && !card.cardId.endsWith(`-${card.rarity}`);
    });
    if (serialRarityMismatch.length) {
      ng(`自動採番cardIdのレアリティが本体と不一致: ${serialRarityMismatch.slice(0, 5).map(card => card.cardId).join(', ')}`);
    } else {
      ok('自動採番cardIdのレアリティはすべてcard.rarityと一致');
    }

    // 空欄は画像未登録（NO IMAGEで出す）。exists('')はルートを見て真になるため明示的に分ける
    const missingImages = cards.filter(card => typeof card.image !== 'string' || (card.image !== '' && !exists(card.image)));
    if (missingImages.length) {
      ng(`assist-cards.jsonに存在しない画像参照がある: ${missingImages.slice(0, 5).map(card => card.cardId).join(', ')}`);
    } else {
      ok(`assist-cards.jsonの画像参照はすべて実在または未登録（${cards.length}件）`);
    }

    const allowed = {
      rarity: new Set(['MR', 'SSR']),
      aura: new Set(['赤', '緑', '黄', '白', '黒', '青']),
      cardType: new Set([
        'ガード', 'かしこさ', 'ジャッジ', 'アサルト', '回避', '師匠',
        'ちから', 'テクニック', '友人', '丈夫さ', 'インパクト', 'フォース',
        '命中', 'メンタル', 'フィジカル', 'クイック', 'サバイブ', 'ライバル',
        'ルミナス', 'バイタル', 'フォーカス', 'タフネス', 'ライフ', 'アキュメン',
      ]),
      monType: new Set(['幻霊', '無機', '創造', '獣族', '魔族', '怪物', null]),
    };
    const invalidAttributes = cards.flatMap(card => Object.entries(allowed)
      .filter(([key, values]) => !values.has(card[key]))
      .map(([key]) => `${card.cardId}.${key}=${String(card[key])}`));
    if (invalidAttributes.length) {
      ng(`assist-cards.jsonに許可外属性がある: ${invalidAttributes.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-cards.jsonのrarity / aura / cardType / monTypeはすべて許可値');
    }

    if (database.schemaVersion !== 3) {
      ng(`assist-cards.jsonのschemaVersionが3でない: ${database.schemaVersion}`);
    } else {
      ok('assist-cards.jsonはschemaVersion 3');
    }
    const removedCardFields = cards.filter(card => 'distance' in card || 'terrain' in card || 'status' in card);
    if (removedCardFields.length) {
      ng(`削除済みdistance / terrain / statusが残っている: ${removedCardFields.slice(0, 5).map(card => card.cardId).join(', ')}`);
    } else {
      ok('distance / terrain / statusはカードDBから削除済み');
    }
    const allowedAccessory = new Set(['unknown', 'yes', 'no']);
    const invalidAccessory = cards.filter(card => !allowedAccessory.has(card.accessoryStatus));
    if (invalidAccessory.length) {
      ng(`accessoryStatusが不正: ${invalidAccessory.slice(0, 5).map(card => card.cardId).join(', ')}`);
    } else {
      ok('全カードのaccessoryStatusが許可値');
    }
    const invalidStats = cards.filter(card => !Array.isArray(card.stats)
      || ![0, 3].includes(card.stats.length)
      || card.stats.some(row => !row || typeof row.label !== 'string' || !row.label.trim()
        || typeof row.value !== 'string' || !/^\+\d+(?:\.\d+)?%?$/.test(row.value))
      || new Set(card.stats.map(row => row.label)).size !== card.stats.length);
    if (invalidStats.length) {
      ng(`statsが空配列または重複なし3項目でない: ${invalidStats.slice(0, 5).map(card => card.cardId).join(', ')}`);
    } else {
      ok('全カードのstatsが空配列または重複なし3項目');
    }
    const ruri = cards.find(card => card.cardId === 'b17h-MR-ruri');
    if (!ruri || ruri.cardType !== 'アキュメン') ng('ルリのcardTypeがアキュメンでない');
    else ok('ルリのcardTypeはアキュメン');
    const invalidRatings = cards.filter(card => card.ratings !== null && Object.values(card.ratings)
      .some(value => value !== null && (!Number.isFinite(value) || value < 0 || value > 5)));
    if (invalidRatings.length) ng(`評価が0〜5の範囲外: ${invalidRatings.slice(0, 5).map(card => card.cardId).join(', ')}`);
    else ok('全カードの評価は0〜5または未入力');
    const invalidDates = cards.filter(card => {
      if (card.releasedAt === null) return false;
      const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(card.releasedAt);
      if (!match) return true;
      const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
      return date.getUTCFullYear() !== Number(match[1]) || date.getUTCMonth() + 1 !== Number(match[2]) || date.getUTCDate() !== Number(match[3]);
    });
    if (invalidDates.length) ng(`実装日がYYYY/MM/DDの実在日でない: ${invalidDates.slice(0, 5).map(card => card.cardId).join(', ')}`);
    else ok('全カードの実装日はYYYY/MM/DDの実在日または未入力');

    const formationRefs = cards.flatMap(card => (card.formations || []).flatMap(formation => [
      ...(formation.cards || []),
      formation.rental,
    ])).filter(Boolean);
    const unknownFormationRefs = [...new Set(formationRefs.filter(cardId => !databaseIdSet.has(cardId)))];
    if (unknownFormationRefs.length) {
      ng(`編成に存在しないcardId参照がある: ${unknownFormationRefs.join(', ')}`);
    } else {
      ok(`編成が参照するcardIdはすべて実在（${new Set(formationRefs).size}種）`);
    }

    const sapoMap = JSON.parse(read('src/data/_audit/sapo-card-map.json'));
    const exactCardIds = sapoMap
      .filter(mapping => mapping.matchType === 'exact')
      .map(mapping => mapping.cardIdCandidates[0]);
    const cardsWithLimitBreak = cards
      .filter(card => card.limitBreak && Object.values(card.limitBreak).some(value => value !== null))
      .map(card => card.cardId);
    const exactCardIdSet = new Set(exactCardIds);
    const limitBreakIdSet = new Set(cardsWithLimitBreak);
    const missingLimitBreak = exactCardIds.filter(cardId => !limitBreakIdSet.has(cardId));
    const unexpectedLimitBreak = cardsWithLimitBreak.filter(cardId => !exactCardIdSet.has(cardId));
    if (cardsWithLimitBreak.length !== exactCardIds.length
        || missingLimitBreak.length || unexpectedLimitBreak.length) {
      ng(`limitBreakとSAPO exact対応が不一致（limitBreak ${cardsWithLimitBreak.length}件 / exact ${exactCardIds.length}件 / 欠落 ${missingLimitBreak.length}件 / 余分 ${unexpectedLimitBreak.length}件）`);
    } else {
      ok(`limitBreakを持つカードがSAPO exact対応と一致（${exactCardIds.length}件）`);
    }
  } catch (error) {
    ng(`assist-cards.jsonの検査に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 12
head('12. アシスト効果DB');
if (!exists('src/data/assist-effects.json') || !exists('src/data/assist-cards.json')) {
  ng('assist-effects.json または assist-cards.json がない');
} else {
  try {
    const effectsDatabase = JSON.parse(read('src/data/assist-effects.json'));
    const assistCards = JSON.parse(read('src/data/assist-cards.json'));
    const cards = effectsDatabase.cards && typeof effectsDatabase.cards === 'object'
      && !Array.isArray(effectsDatabase.cards) ? effectsDatabase.cards : {};
    const expectedIds = Array.isArray(assistCards.cards)
      ? assistCards.cards.map(card => card.cardId) : [];
    const actualIds = Object.keys(cards);
    const expectedIdSet = new Set(expectedIds);
    const actualIdSet = new Set(actualIds);
    const missingIds = expectedIds.filter(cardId => !actualIdSet.has(cardId));
    const unexpectedIds = actualIds.filter(cardId => !expectedIdSet.has(cardId));
    if (expectedIdSet.size !== expectedIds.length || actualIds.length !== expectedIds.length
        || missingIds.length || unexpectedIds.length) {
      ng(`assist-effects.jsonのcardId集合が不一致（効果DB ${actualIds.length}件 / カードDB ${expectedIds.length}件 / 欠落 ${missingIds.length}件 / 余分 ${unexpectedIds.length}件）`);
    } else {
      ok(`assist-effects.jsonのcardId集合がassist-cards.jsonと完全一致（${actualIds.length}件）`);
    }

    const allowedRanks = new Set(['無凸', '1凸', '2凸', '3凸', '4凸']);
    const allEffects = actualIds.flatMap(cardId => Array.isArray(cards[cardId]?.effects)
      ? cards[cardId].effects.map(effect => ({ cardId, effect })) : []);
    const invalidRanks = allEffects.filter(({ effect }) => !allowedRanks.has(effect.unlockRank));
    if (invalidRanks.length) {
      ng(`assist-effects.jsonに許可外unlockRankがある: ${invalidRanks.slice(0, 5).map(({ cardId, effect }) => `${cardId}.${effect.effectId}=${String(effect.unlockRank)}`).join(', ')}`);
    } else {
      ok('assist-effects.jsonのunlockRankはすべて許可値');
    }

    const effectIds = allEffects.map(({ effect }) => effect.effectId);
    const duplicateEffectIds = effectIds.filter((effectId, index) => effectIds.indexOf(effectId) !== index);
    if (duplicateEffectIds.length) {
      ng(`assist-effects.jsonのeffectIdが重複: ${[...new Set(duplicateEffectIds)].slice(0, 5).join(', ')}`);
    } else {
      ok(`assist-effects.jsonのeffectIdはファイル全体で一意（${effectIds.length}件）`);
    }

    const invalidSortOrders = [];
    const duplicateTriples = [];
    const invalidStatuses = [];
    for (const cardId of actualIds) {
      const card = cards[cardId];
      const effects = Array.isArray(card?.effects) ? card.effects : null;
      if (!effects) {
        invalidSortOrders.push(`${cardId}: effectsが配列ではない`);
        invalidStatuses.push(`${cardId}: effectsが配列ではない`);
        continue;
      }
      const expectedSortOrders = effects.map((_, index) => index + 1);
      if (effects.some((effect, index) => effect.sortOrder !== expectedSortOrders[index])) {
        invalidSortOrders.push(cardId);
      }
      const triples = effects.map(effect => JSON.stringify([
        effect.name,
        effect.description,
        effect.unlockRank,
      ]));
      if (new Set(triples).size !== triples.length) duplicateTriples.push(cardId);
      if ((card.status === 'draft' && effects.length !== 0)
          || (card.status === 'verified' && effects.length === 0)
          || (card.status !== 'draft' && card.status !== 'verified')) {
        invalidStatuses.push(cardId);
      }
    }

    if (invalidSortOrders.length) {
      ng(`assist-effects.jsonのsortOrderが1からの連番ではない: ${invalidSortOrders.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-effects.jsonのsortOrderは全カードで1からの連番');
    }
    if (duplicateTriples.length) {
      ng(`assist-effects.jsonの同一カード内にname + description + unlockRankの重複がある: ${duplicateTriples.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-effects.jsonの同一カード内にname + description + unlockRankの重複なし');
    }
    if (invalidStatuses.length) {
      ng(`assist-effects.jsonのstatusとeffectsの空・非空が不整合: ${invalidStatuses.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-effects.jsonのdraftはeffects空、verifiedはeffects非空');
    }

    // 表記チェックは「OCRのUI片が本文へ混入した」もの＝データとして誤りのものだけに限定する。
    // 括弧の全角半角・+の前後空白・読点後の空白・英字ローマ数字は文字形の揺れにすぎず、
    // OCR取り込み時に scripts/assist-effect-ocr.js のサニタイザが吸収するため検証では落とさない。
    const invalidEffectText = allEffects.filter(({ effect }) => (
      /MAX↑/.test(String(effect.name || ''))
      || /MAX↑/.test(String(effect.description || ''))
      || /^•/m.test(String(effect.name || ''))
      || /^•/m.test(String(effect.description || ''))
    ));
    if (invalidEffectText.length) {
      ng(`アシスト効果にOCR由来のUI片が残っている（${invalidEffectText.length}件: ${invalidEffectText.slice(0, 5)
        .map(({ cardId, effect }) => `${cardId}.${effect.effectId}`).join(', ')}）`);
    } else {
      ok('アシスト効果にMAX↑・行頭•のOCR由来UI片なし');
    }
  } catch (error) {
    ng(`assist-effects.jsonの検査に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 13
head('13. アシスト能力DB');
if (!exists('src/data/assist-abilities.json') || !exists('src/data/assist-cards.json')) {
  ng('assist-abilities.json または assist-cards.json がない');
} else {
  try {
    const abilitiesDatabase = JSON.parse(read('src/data/assist-abilities.json'));
    const assistCards = JSON.parse(read('src/data/assist-cards.json'));
    if (abilitiesDatabase.schemaVersion !== 2) {
      throw new Error(`schemaVersionが2ではありません: ${abilitiesDatabase.schemaVersion}`);
    }
    if (!Array.isArray(abilitiesDatabase.abilities)) {
      throw new Error('abilitiesが配列ではありません');
    }
    const abilities = abilitiesDatabase.abilities;
    const cardIds = new Set(Array.isArray(assistCards.cards)
      ? assistCards.cards.map(card => card.cardId) : []);

    const abilityIds = abilities.map(ability => ability.abilityId);
    const invalidAbilityIds = abilityIds.filter(abilityId => typeof abilityId !== 'string' || !/^ab-[0-9]{4,}$/.test(abilityId));
    if (invalidAbilityIds.length) {
      ng(`assist-abilities.jsonのabilityId形式が不正: ${invalidAbilityIds.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのabilityIdはab-####形式');
    }
    const duplicateAbilityIds = abilityIds
      .filter((abilityId, index) => abilityIds.indexOf(abilityId) !== index);
    if (duplicateAbilityIds.length) {
      ng(`assist-abilities.jsonのabilityIdが重複: ${[...new Set(duplicateAbilityIds)].slice(0, 5).join(', ')}`);
    } else {
      ok(`assist-abilities.jsonのabilityIdはファイル全体で一意（${abilityIds.length}件）`);
    }

    const invalidLegacyIds = abilities.filter(ability => ability.legacyId !== null &&
      (!Number.isInteger(ability.legacyId) || ability.legacyId <= 0));
    if (invalidLegacyIds.length) {
      ng(`assist-abilities.jsonのlegacyIdが正の整数またはnullでない: ${invalidLegacyIds.slice(0, 5).map(ability => ability.abilityId).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのlegacyIdは正の整数またはnull');
    }
    const legacyIds = abilities.map(ability => ability.legacyId).filter(legacyId => legacyId !== null);
    const duplicateLegacyIds = legacyIds
      .filter((legacyId, index) => legacyIds.indexOf(legacyId) !== index);
    if (duplicateLegacyIds.length) {
      ng(`assist-abilities.jsonのlegacyIdが重複: ${[...new Set(duplicateLegacyIds)].slice(0, 5).join(', ')}`);
    } else {
      ok(`assist-abilities.jsonのlegacyIdはファイル全体で一意（${legacyIds.length}件）`);
    }

    const allowedLinkStatuses = new Set(['resolved', 'ambiguous', 'unlinked']);
    const invalidLinkStatuses = abilities
      .filter(ability => !allowedLinkStatuses.has(ability.linkStatus));
    if (invalidLinkStatuses.length) {
      ng(`assist-abilities.jsonに許可外linkStatusがある: ${invalidLinkStatuses.slice(0, 5).map(ability => `${ability.abilityId}=${String(ability.linkStatus)}`).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのlinkStatusはすべて許可値');
    }

    const invalidCardIds = abilities.filter(ability => (
      ability.linkStatus === 'resolved'
        ? typeof ability.cardId !== 'string' || !cardIds.has(ability.cardId)
        : ability.cardId !== null
    ));
    if (invalidCardIds.length) {
      ng(`assist-abilities.jsonのlinkStatusとcardIdが不整合: ${invalidCardIds.slice(0, 5).map(ability => ability.abilityId).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのresolvedは実在cardId、resolved以外はcardId null');
    }

    const allowedSources = new Set(['イベント', '閃き', 'EXトレ', '伝授']);
    const invalidSources = abilities.filter(ability => !allowedSources.has(ability.source));
    if (invalidSources.length) {
      ng(`assist-abilities.jsonに許可外sourceがある: ${invalidSources.slice(0, 5).map(ability => `${ability.abilityId}=${String(ability.source)}`).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのsourceはすべて許可値');
    }

    const allowedAbilityRarities = new Set(['MR', 'SSR', 'SR', 'その他']);
    const invalidAbilityRarities = abilities.filter(ability => ability.rarity !== null && !allowedAbilityRarities.has(ability.rarity));
    if (invalidAbilityRarities.length) {
      ng(`assist-abilities.jsonに許可外rarityがある: ${invalidAbilityRarities.slice(0, 5).map(ability => `${ability.abilityId}=${String(ability.rarity)}`).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのrarityは既存nullまたは能力専用許可値');
    }

    const emptySourceNames = abilities
      .filter(ability => typeof ability.sourceName !== 'string' || ability.sourceName.length === 0);
    if (emptySourceNames.length) {
      ng(`assist-abilities.jsonのsourceNameが空: ${emptySourceNames.slice(0, 5).map(ability => ability.abilityId).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのsourceNameは全件非空');
    }

    const sortOrdersByCard = new Map();
    const invalidSortOrders = [];
    for (const ability of abilities) {
      if (ability.linkStatus === 'resolved') {
        if (!sortOrdersByCard.has(ability.cardId)) sortOrdersByCard.set(ability.cardId, []);
        sortOrdersByCard.get(ability.cardId).push(ability);
      } else if (ability.sortOrder !== null) {
        invalidSortOrders.push(ability.abilityId);
      }
    }
    for (const group of sortOrdersByCard.values()) {
      const sorted = group.slice().sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
      sorted.forEach((ability, index) => {
        if (ability.sortOrder !== index + 1) invalidSortOrders.push(ability.abilityId);
      });
    }
    if (invalidSortOrders.length) {
      ng(`assist-abilities.jsonのsortOrderが不正: ${invalidSortOrders.slice(0, 5).join(', ')}`);
    } else {
      ok('assist-abilities.jsonのresolvedはcardId内で1からの連番、resolved以外はnull');
    }
  } catch (error) {
    ng(`assist-abilities.jsonの検査に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 14
head('14. 静的アシストカード詳細');
if (!exists('src/data/assist-cards.json')) {
  ng('assist-cards.json がないため生成カードページを検査できない');
} else if (!exists('assist-detail.css')) {
  ng('生成カード詳細用のassist-detail.cssがない');
} else {
  try {
    // 準備中（hidden: true）のカードは詳細ページも一覧の行も作らない
    const allDbCards = JSON.parse(read('src/data/assist-cards.json')).cards || [];
    const cards = allDbCards.filter(card => card.hidden !== true);
    const hiddenCardPages = allDbCards.filter(card => card.hidden === true && exists(`cards/${card.cardId}.html`));
    if (hiddenCardPages.length) {
      ng(`準備中カードの詳細ページが残っている: ${hiddenCardPages.map(card => card.cardId).join(', ')}`);
    }
    const abilities = exists('src/data/assist-abilities.json')
      ? JSON.parse(read('src/data/assist-abilities.json')).abilities || []
      : [];
    const effectsByCard = exists('src/data/assist-effects.json')
      ? JSON.parse(read('src/data/assist-effects.json')).cards || {}
      : {};
    const resolvedAbilityCounts = new Map();
    const resolvedAbilitiesByCard = new Map();
    for (const ability of abilities) {
      if (ability.linkStatus !== 'resolved' || ability.status !== 'verified') continue;
      resolvedAbilityCounts.set(ability.cardId, (resolvedAbilityCounts.get(ability.cardId) || 0) + 1);
      if (!resolvedAbilitiesByCard.has(ability.cardId)) resolvedAbilitiesByCard.set(ability.cardId, []);
      resolvedAbilitiesByCard.get(ability.cardId).push(ability);
    }
    const expectedPaths = cards.map(card => `cards/${card.cardId}.html`);
    const expectedSet = new Set(expectedPaths);
    const allCardHtml = fs.readdirSync(path.join(REPO, 'cards'), { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.html'))
      .map(entry => `cards/${entry.name}`);
    const actualGenerated = allCardHtml.filter(relative => (
      /元データ: src\/data\/assist-cards\.json/.test(read(relative))
    ));
    const missing = expectedPaths.filter(relative => !exists(relative));
    const unexpected = actualGenerated.filter(relative => !expectedSet.has(relative));
    const duplicates = expectedPaths.filter((relative, index) => expectedPaths.indexOf(relative) !== index);
    if (missing.length || unexpected.length || duplicates.length || actualGenerated.length !== cards.length) {
      ng(`生成カードページがDBと1対1でない（DB ${cards.length} / 実在 ${actualGenerated.length} / 欠落 ${missing.length} / 余分 ${unexpected.length} / 重複ID ${duplicates.length}）`);
    } else {
      ok(`生成カードページ ${cards.length}件がassist-cards.jsonと1対1`);
    }

    const qualityIssues = [];
    const titles = [];
    const descriptions = [];
    const canonicals = [];
    const headings = [];
    for (const card of cards) {
      const relative = `cards/${card.cardId}.html`;
      if (!exists(relative)) continue;
      const html = read(relative);
      const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
      const description = html.match(/<meta\b(?=[^>]*\bname=["']description["'])(?=[^>]*\bcontent=["']([^"']*)["'])[^>]*>/i)?.[1];
      const canonical = html.match(/<link\b(?=[^>]*\brel=["']canonical["'])(?=[^>]*\bhref=["']([^"']*)["'])[^>]*>/i)?.[1];
      const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
      const expectedCanonical = `https://line-monster-farm-tetteikouryaku.com/cards/${card.cardId}.html`;
      const expectedImage = `src="../${card.image || 'img/site/no-image.svg'}"`;
      const rawRatingCount = Object.values(card.ratings || {}).filter(value => value !== null).length;
      const expectedRatingCount = rawRatingCount ? rawRatingCount + 2 : 0;
      const actualRatingCount = (html.match(/<div class="assist-rating-card(?:\s|\")/g) || []).length;
      const expectedAbilityCount = resolvedAbilityCounts.get(card.cardId) || 0;
      const actualAbilityCount = (html.match(/<article class="assist-ability-card[\s"]/g) || []).length;
      if (!title || !description || !canonical || !h1) qualityIssues.push(`${relative}: title/description/canonical/h1欠落`);
      else if (canonical !== expectedCanonical) qualityIssues.push(`${relative}: canonicalが自URLでない`);
      if (!html.includes(expectedImage)) qualityIssues.push(`${relative}: カード画像参照がDBと不一致`);
      if (!html.includes('<link rel="stylesheet" href="../assist-detail.css">')) qualityIssues.push(`${relative}: 専用CSS参照がない`);
      if (/<h[1-3]\b(?![^>]*\bclass=)[^>]*>/i.test(html)) qualityIssues.push(`${relative}: classの無いh1-h3がある`);
      if (actualRatingCount !== expectedRatingCount) qualityIssues.push(`${relative}: 評価カード数がDBと不一致`);
      if (actualAbilityCount !== expectedAbilityCount) qualityIssues.push(`${relative}: 能力カード数がDBと不一致`);
      if (/class="explanation-section"/.test(html)) qualityIssues.push(`${relative}: 下余白のない旧解説枠を使用`);
      titles.push(title);
      descriptions.push(description);
      canonicals.push(canonical);
      headings.push(h1);
    }
    const duplicateCount = values => values.length - new Set(values).size;
    const duplicateMeta = duplicateCount(titles) + duplicateCount(descriptions)
      + duplicateCount(canonicals) + duplicateCount(headings);
    if (qualityIssues.length || duplicateMeta) {
      ng(`生成カードの固有メタデータが不正（問題 ${qualityIssues.length} / 重複 ${duplicateMeta}）${qualityIssues.length ? `: ${qualityIssues.slice(0, 3).join(', ')}` : ''}`);
    } else {
      ok(`生成カード ${cards.length}件すべてtitle / description / canonical / h1があり固有`);
    }

    const missingImages = cards.filter(card => card.image && !exists(card.image));
    if (missingImages.length) {
      ng(`生成カードの画像参照が実在しない: ${missingImages.slice(0, 5).map(card => card.image).join(', ')}`);
    } else {
      ok(`生成カード ${cards.length}件の画像参照はすべて実在または未登録（NO IMAGE）`);
    }

    const stripTags = value => String(value || '').replace(/<[^>]+>/g, '');
    const sitemapPaths = exists('sitemap.xml')
      ? new Set([...read('sitemap.xml').matchAll(/<loc>https?:\/\/[^/]+\/(.*?)<\/loc>/g)].map(match => match[1]))
      : new Set();
    const gateIssues = [];
    const indexedCards = [];
    const noindexedCards = [];
    for (const card of cards) {
      const relative = `cards/${card.cardId}.html`;
      if (!exists(relative)) continue;
      const html = read(relative);
      const effects = effectsByCard[card.cardId]?.effects || [];
      const cardAbilities = resolvedAbilitiesByCard.get(card.cardId) || [];
      const effectChars = effects.reduce((sum, effect) => (
        sum + stripTags(effect.name).length + stripTags(effect.description).length
      ), 0);
      const abilityChars = cardAbilities.reduce((sum, ability) => (
        sum + stripTags(ability.name).length + stripTags(ability.description).length
      ), 0);
      const explanationChars = stripTags(card.explanation).length;
      const visibleChars = effectChars + abilityChars + explanationChars;
      const expectedIndexable = visibleChars >= 800 && explanationChars >= 50;
      const inSitemap = sitemapPaths.has(relative);
      const hasRobots = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i.test(html);
      const hasNoindexFollow = /<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["']noindex,follow["'])[^>]*>/i.test(html);
      const hasAds = /adsbygoogle/i.test(html);
      if (expectedIndexable) indexedCards.push(relative);
      else noindexedCards.push(relative);
      if (inSitemap !== expectedIndexable) gateIssues.push(`${relative}: sitemap=${inSitemap} gate=${expectedIndexable}`);
      if (expectedIndexable && hasRobots) gateIssues.push(`${relative}: index対象にrobotsメタあり`);
      if (!expectedIndexable && !hasNoindexFollow) gateIssues.push(`${relative}: noindex,followなし`);
      if (expectedIndexable && !hasAds) gateIssues.push(`${relative}: index対象に広告なし`);
      if (!expectedIndexable && hasAds) gateIssues.push(`${relative}: noindex対象に広告あり`);
    }
    if (gateIssues.length) {
      ng(`カードゲートとsitemap・robots・広告が不一致 ${gateIssues.length}件: ${gateIssues.slice(0, 5).join(', ')}`);
    } else {
      ok(`カードゲート一致（index ${indexedCards.length}件 / noindex ${noindexedCards.length}件、可視本文800字以上かつ解説50字以上）`);
    }

    const assistHtml = exists('assist.html') ? read('assist.html') : '';
    const legacyAssistLinks = assistHtml.match(/href=["']cards\/card\.html#[^"']+["']/g) || [];
    const staticAssistLinks = [...assistHtml.matchAll(/href=["']cards\/([^"'#]+\.html)["']/g)]
      .map(match => `cards/${match[1]}`)
      .filter(relative => expectedSet.has(relative));
    const missingAssistTargets = staticAssistLinks.filter(relative => !exists(relative));
    const missingCardLinks = expectedPaths.filter(relative => !staticAssistLinks.includes(relative));
    const duplicateCardLinks = staticAssistLinks.filter((relative, index) => staticAssistLinks.indexOf(relative) !== index);
    if (legacyAssistLinks.length || staticAssistLinks.length !== cards.length || missingAssistTargets.length
      || missingCardLinks.length || duplicateCardLinks.length) {
      ng(`assist.htmlのカード導線が不正（旧形式 ${legacyAssistLinks.length} / 静的 ${staticAssistLinks.length} / リンク切れ ${missingAssistTargets.length} / 欠落 ${missingCardLinks.length} / 重複 ${duplicateCardLinks.length}）`);
    } else {
      ok(`assist.htmlのカードリンク ${staticAssistLinks.length}件が静的URLで全件実在`);
    }

    const redirectPath = 'cards/SSR-hori.html';
    const redirectHtml = exists(redirectPath) ? read(redirectPath) : '';
    const redirectCanonical = redirectHtml.match(/<link\b(?=[^>]*\brel=["']canonical["'])(?=[^>]*\bhref=["']([^"']+)["'])[^>]*>/i)?.[1];
    const redirectValid = redirectCanonical === 'https://line-monster-farm-tetteikouryaku.com/cards/f9-SSR-hori.html'
      && /<meta\b(?=[^>]*\bhttp-equiv=["']refresh["'])(?=[^>]*\bcontent=["']0; url=f9-SSR-hori\.html["'])[^>]*>/i.test(redirectHtml)
      && /href=["']f9-SSR-hori\.html["']/.test(redirectHtml)
      && !/<meta\b(?=[^>]*\bname=["']robots["'])[^>]*>/i.test(redirectHtml)
      && !sitemapPaths.has(redirectPath);
    if (!redirectValid) {
      ng('cards/SSR-hori.htmlのcanonical・meta refresh・通常リンク・robots・sitemap除外が不正');
    } else {
      ok('cards/SSR-hori.htmlは新URLへcanonical・meta refresh・通常リンクで誘導しsitemap非掲載');
    }

    // 旧URL共通ページ（cards/card.html・monsters/monster.html）は本文を持たないJSリダイレクトの
    // 踏み台である。広告を載せるとAdSenseの「コンテンツのないページ」に触れ、無効IDで本文なしの
    // 200を返すとソフト404になる（GSCでcards/card.htmlを検出）。2ファイルを同じ観点で検査する
    const legacyStubs = [
      { path: 'cards/card.html', robots: 'noindex,follow', dest: '../assist.html' },
      { path: 'monsters/monster.html', robots: 'noindex,nofollow', dest: '../monsters.html' },
    ];
    const legacyStubIssues = [];
    for (const stub of legacyStubs) {
      if (!exists(stub.path)) { legacyStubIssues.push(`${stub.path} が不在`); continue; }
      const html = read(stub.path);
      const robotsRe = new RegExp(
        `<meta\\b(?=[^>]*\\bname=["']robots["'])(?=[^>]*\\bcontent=["']${stub.robots}["'])[^>]*>`, 'i');
      if (!robotsRe.test(html)) legacyStubIssues.push(`${stub.path} に ${stub.robots} が無い`);
      if (/adsbygoogle/i.test(html)) legacyStubIssues.push(`${stub.path} に adsbygoogle がある`);
      // 誘導先は card.html が即値、monster.html は変数経由（map未収録時のフォールバック）なので、
      // location.replace の存在と誘導先リテラルの存在を別々に検査する
      const destLiteral = new RegExp(`['"]${stub.dest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`);
      if (!/location\.replace\(/.test(html) || !destLiteral.test(html)) {
        legacyStubIssues.push(`${stub.path} が無効IDで ${stub.dest} へ location.replace しない`);
      }
    }
    if (legacyStubIssues.length) {
      ng(`旧URL共通ページの検査FAIL: ${legacyStubIssues.join(' / ')}`);
    } else {
      ok(`旧URL共通ページ ${legacyStubs.length}件はnoindex・adsbygoogleなし・無効IDで一覧へリダイレクト`);
    }

    // assist.htmlの評価（総合・一致）と距離・地形はビルド時にdata属性へ埋め込む。
    // 実行時にFirestoreや旧cards-data.jsを読むとCMS公開が一覧へ反映されない（実障害）ので、
    // 一覧HTMLに実行時取得が残っていないこと、フィルタがdata属性を見ていることを検査する
    const listRegion = assistHtml.slice(
      assistHtml.indexOf('<!-- ASSIST_CARD_LIST:START -->'),
      assistHtml.indexOf('<!-- ASSIST_CARD_LIST:END -->'),
    );
    const assistListIssues = [];
    if (/firebase|firestore|cards\/cards-data\.js|cardsData/.test(assistHtml)) {
      assistListIssues.push('Firestore・cards-data.jsを実行時に読んでいる');
    }
    if (!/card\.dataset\.dist === currentDist/.test(assistHtml) || !/card\.dataset\.terrain/.test(assistHtml)) {
      assistListIssues.push('距離・地形フィルタがdata-dist / data-terrainを見ていない');
    }
    if (!/parseFloat\(a\.dataset\.score\)/.test(assistHtml)) {
      assistListIssues.push('評価順ソートがdata-scoreを見ていない');
    }
    const assistDb = cards;
    const ratedInDb = assistDb.filter(card => card.ratings && Object.values(card.ratings).some(v => v !== null && v !== undefined));
    const scoredInHtml = (listRegion.match(/data-score="\d\.\d"/g) || []).length;
    if (scoredInHtml !== ratedInDb.length) {
      assistListIssues.push(`評価付きカード数が不一致（3DB ${ratedInDb.length}件 / 一覧data-score ${scoredInHtml}件）`);
    }
    // 距離・地形は assist-aptitudes.json を優先し、無ければCMSのイベント2から読む（build-assist-pages.jsと同じ解決）
    const { resolveAptitude } = require('./build-assist-pages');
    const aptitudeCards = JSON.parse(read('src/data/assist-aptitudes.json')).cards || {};
    const resolved = assistDb.map(card => resolveAptitude(card, aptitudeCards));
    const distInHtml = (listRegion.match(/ data-dist="/g) || []).length;
    const terrainInHtml = (listRegion.match(/ data-terrain="/g) || []).length;
    const distInJson = resolved.filter(a => a.dist).length;
    const terrainInJson = resolved.filter(a => Array.isArray(a.terrain) && a.terrain.length).length;
    if (distInHtml !== distInJson || terrainInHtml !== terrainInJson) {
      assistListIssues.push(`距離・地形の埋め込み数が不一致（JSON+イベント2 距離${distInJson}/地形${terrainInJson} / 一覧 距離${distInHtml}/地形${terrainInHtml}）`);
    }
    if (assistListIssues.length) {
      ng(`assist.htmlの評価・適性の静的埋め込みに問題: ${assistListIssues.join(' / ')}`);
    } else {
      ok(`assist.htmlの評価・適性は生成時埋め込み（評価${scoredInHtml}件・距離${distInHtml}件・地形${terrainInHtml}件、実行時のFirestore/cards-data.js参照なし）`);
    }

    // 検索・絞り込みのGA4計測（P14-3）。イベント整形はGTM側なので、サイト側は
    // dataLayerへのpushと、oninputの1文字ごと送信を防ぐデバウンスが崩れていないことを検査する
    const trackingIssues = [];
    if (!/function pushAssistEvent\s*\(/.test(assistHtml)) trackingIssues.push('pushAssistEventの定義がない');
    if (!/function visibleCardCount\s*\(/.test(assistHtml)) trackingIssues.push('visibleCardCountの定義がない');
    if (!/result_count:/.test(assistHtml)) trackingIssues.push('result_countを同送していない');
    const pushCalls = (assistHtml.match(/pushAssistEvent\(/g) || []).length - 1;   // 定義行を除く
    if (pushCalls < 5) trackingIssues.push(`pushAssistEventの呼び出しが${pushCalls}箇所（検索・レアリティ・距離・地形・ソートの5箇所必要）`);
    if (!/setTimeout\([\s\S]{0,400}?assist_search[\s\S]{0,200}?\}, 1000\)/.test(assistHtml)) {
      trackingIssues.push('検索イベントの1秒デバウンスがない（oninputごとに送るとデータが汚れる）');
    }
    if (!/term\.length < 2/.test(assistHtml)) trackingIssues.push('検索イベントの2文字下限がない');
    if (trackingIssues.length) {
      ng(`assist.htmlの検索・絞り込み計測が不正 ${trackingIssues.length}件: ${trackingIssues.join(', ')}`);
    } else {
      ok(`assist.htmlの検索・絞り込み計測が整合（dataLayer push ${pushCalls}箇所・result_count同送・1秒デバウンス・2文字下限）`);
    }
  } catch (error) {
    ng(`静的アシストカード詳細の検査に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 15
head('15. アシストCMSソース境界');
if (!exists('_cms/gas/20_assist.gs') || !exists('_cms/gas/ui_assist.html')) {
  ng('アシストCMSの必須ソースがない');
} else {
  try {
    const { validateRoot } = require('./verify-assist-cms');
    const assistCmsIssues = validateRoot(REPO);
    if (assistCmsIssues.length) {
      ng(`アシストCMS検査FAIL ${assistCmsIssues.length}件: ${assistCmsIssues.slice(0, 5).join(', ')}`);
    } else {
      ok('アシストCMSのソース境界を維持し、3DB構造と編集APIが整合');
    }
  } catch (error) {
    ng(`アシストCMS検査の実行に失敗: ${error.message}`);
  }
}

// ---------------------------------------------------------------- 16
head('16. アシスト効果OCR候補');
if (!exists('scripts/test-assist-effect-ocr.js')) {
  ng('アシスト効果OCRテストがない');
} else {
  const result = childProcess.spawnSync(process.execPath, ['scripts/test-assist-effect-ocr.js'], {
    cwd: REPO, encoding: 'utf8',
  });
  if (result.status !== 0) ng(`アシスト効果OCRテストFAIL: ${(result.stderr || result.stdout).trim()}`);
  else ok('効果OCRは背景分類・青丸解放段階・スクロール重複・既存DB差分を検査');
}
if (!exists('scripts/test-assist-effect-payload.js')) {
  ng('アシスト効果読取JSON（Claude読取→CMS貼り付け）のテストがない');
} else {
  const result = childProcess.spawnSync(process.execPath, ['scripts/test-assist-effect-payload.js'], {
    cwd: REPO, encoding: 'utf8',
  });
  if (result.status !== 0) ng(`アシスト効果読取JSONテストFAIL: ${(result.stderr || result.stdout).trim()}`);
  else ok('効果読取JSONは表記規約・解放ランク順・条件整合・既存DB差分を検査し、CMS貼り付けで同じ形へ変換');
}
if (!exists('scripts/test-assist-ability-payload.js')) {
  ng('アシスト能力読取JSON（Claude読取→CMS取り込み）のテストがない');
} else {
  const result = childProcess.spawnSync(process.execPath, ['scripts/test-assist-ability-payload.js'], {
    cwd: REPO, encoding: 'utf8',
  });
  if (result.status !== 0) ng(`アシスト能力読取JSONテストFAIL: ${(result.stdout || result.stderr).trim().split('\n').filter(line => /^FAIL|^\s/.test(line)).slice(0, 10).join(' / ')}`);
  else ok('能力読取JSONは表記規約と判定（登録済み・紐付け・新規）を検査し、GASの判定・取り込みAPIと一致');
}
if (!exists('scripts/test-assist-stats-gas.js')) {
  ng('ステータス読取JSON（Claude読取→CMS取り込み）のテストがない');
} else {
  const result = childProcess.spawnSync(process.execPath, ['scripts/test-assist-stats-gas.js'], {
    cwd: REPO, encoding: 'utf8',
  });
  if (result.status !== 0) ng(`ステータス読取JSONテストFAIL: ${(result.stderr || result.stdout).trim().split('\n').filter(line => /^FAIL/.test(line)).slice(0, 10).join(' / ')}`);
  else ok('ステータス読取JSONは最大Lv・項目・カードタイプを検査し、GASは全部書くか何も書かず、登録済みの値を勝手に上書きしない');
}

// ---------------------------------------------------------------- 17
head('17. ガチャDB');
{
  const required = [
    'src/data/gachas.json',
    'src/data/gacha-types.json',
    'src/data/monster-ids.json',
    'src/data/assist-cards.json',
  ];
  const missing = required.filter(file => !exists(file));
  let issues = missing.map(file => `必須ファイルがない: ${file}`);
  if (!issues.length) {
    try {
      issues = validateGachaData({
        root: REPO,
        gachaDb: JSON.parse(read('src/data/gachas.json')),
        typeDb: JSON.parse(read('src/data/gacha-types.json')),
        monsterDb: JSON.parse(read('src/data/monster-ids.json')).monsters,
        cardDb: JSON.parse(read('src/data/assist-cards.json')).cards,
      });
    } catch (error) {
      issues = [`検査の実行に失敗: ${error.message}`];
    }
  }
  for (const [file, style, names] of [
    ['index.html', 'html', ['PICKUP:MONSTER', 'PICKUP:CARD', 'NAV']],
    ['index.html', 'js', ['UPDATES']],
    ['reroll.html', 'html', ['REROLL']],
  ]) {
    if (!exists(file)) {
      issues.push(`必須ファイルがない: ${file}`);
      continue;
    }
    const source = read(file);
    for (const name of names) {
      for (const edge of ['START', 'END']) {
        const marker = style === 'js' ? `// GACHA:${name}:${edge}` : `<!-- GACHA:${name}:${edge} -->`;
        const count = source.split(marker).length - 1;
        if (count !== 1) issues.push(`${file}: ${marker} が${count}個（1個必須）`);
      }
    }
  }
  if (exists('build.js')) {
    const buildSource = read('build.js');
    const uses = (buildSource.match(/replaceMarkerBlock\(/g) || []).length;
    if (!/function replaceMarkerBlock\s*\(/.test(buildSource) || uses < 6) {
      issues.push('build.jsが共通replaceMarkerBlockを全マーカー置換に使用していない');
    }
    issues.push(...gachaBuildPostprocessIssues(buildSource));
  }
  if (!exists('scripts/verify-gacha-cms.js')) {
    issues.push('必須ファイルがない: scripts/verify-gacha-cms.js');
  } else {
    try {
      const { validateRoot } = require('./verify-gacha-cms');
      const gachaCmsIssues = validateRoot(REPO);
      issues.push(...gachaCmsIssues.map(issue => `ガチャCMS: ${issue}`));
    } catch (error) {
      issues.push(`ガチャCMS検査の実行に失敗: ${error.message}`);
    }
  }
  if (issues.length) ng(`ガチャDB検査FAIL ${issues.length}件: ${issues.slice(0, 5).join(', ')}`);
  else ok(`ガチャDBが整合（ピックアップ上限 ${PICKUP_SLOTS}枠）`);
}

// ---------------------------------------------------------------- 18
head('18. 計測タグ（GTM）');
{
  const GTM_ID = 'GTM-PC4NG733';
  // 休止中スタブ（docs/dormant-files.md）とSearch Console所有権確認ファイルは対象外
  const EXEMPT = new Set([
    'google59378bd79752d094.html', 'cards/SSR-hori.html', 'cards/card.html', 'monsters/monster.html',
    'ability-search.html', 'game-runner.html', 'friend.html', 'assist-card-search.html',
    'game-2048.html', 'monsuta-shindan.html', 'bbs.html', 'assist-ranking.html',
    'npc-regen.html', 'ability-ranking.html', 'monster-quiz.html',
    'abilitypoint/index.html', 'abilitypoint/index2.html', 'ability-db.html',
    'lMfdb-index-20-23.html',
  ]);
  const collect = (dir, out) => {
    for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (/^(\.|node_modules$|_cms$|monster$|assist-cards$|assist-abilities$)/.test(entry.name)) continue;
        collect(rel, out);
      } else if (entry.name.endsWith('.html')) out.push(rel);
    }
    return out;
  };
  const targets = collect('', []).filter(rel => !EXEMPT.has(rel));
  const missing = [];
  const duplicated = [];
  const outsideHead = [];
  for (const rel of targets) {
    const html = read(rel);
    const hits = (html.match(new RegExp(GTM_ID, 'g')) || []).length;
    if (hits === 0) { missing.push(rel); continue; }
    if (hits > 1) { duplicated.push(rel); continue; }
    const headEnd = html.search(/<\/head>/i);
    if (headEnd === -1 || html.indexOf(GTM_ID) > headEnd) outsideHead.push(rel);
  }
  if (missing.length) ng(`GTMタグが無いページ ${missing.length}件: ${missing.slice(0, 5).join(', ')}`);
  else ok(`公開HTML ${targets.length}件すべてにGTMタグ（${GTM_ID}）あり`);
  if (duplicated.length) ng(`GTMタグが重複するページ ${duplicated.length}件: ${duplicated.slice(0, 5).join(', ')}`);
  else ok('GTMタグの二重計測なし（全ページ1回のみ）');
  if (outsideHead.length) ng(`GTMタグが<head>外にあるページ ${outsideHead.length}件: ${outsideHead.slice(0, 5).join(', ')}`);
  else ok('GTMタグはすべて<head>内');
  // GA4測定IDはGTM管理画面で設定する。サイト側へ直書きすると二重計測になる
  const gaHardcoded = targets.filter(rel => /G-J6STLRQ032|www\.googletagmanager\.com\/gtag\/js/.test(read(rel)));
  if (gaHardcoded.length) ng(`GA4測定IDまたはgtag.jsが直書きされている ${gaHardcoded.length}件: ${gaHardcoded.slice(0, 5).join(', ')}`);
  else ok('GA4測定ID・gtag.jsの直書きなし（GTM経由のみ）');
}

// ---------------------------------------------------------------- 19
head('19. 技DB・血統ページ');
{
  const issues = [];
  const hasSkillDb = exists('src/data/monster-skills.json');
  const hasAbilityDb = exists('src/data/skill-abilities.json');
  const hasBuffDb = exists('src/data/skill-buffs.json');
  if (!hasSkillDb) issues.push('必須ファイルがない: src/data/monster-skills.json');
  if (!hasAbilityDb) issues.push('必須ファイルがない: src/data/skill-abilities.json');
  if (!hasBuffDb) issues.push('必須ファイルがない: src/data/skill-buffs.json');
  if (!exists('blood.css')) issues.push('必須ファイルがない: blood.css');

  // ページに出るのは各技・各技能力の最新版だけ。旧版はロールバック用にDBへ残る。
  let skills = [];
  let currentSkills = [];
  let abilities = [];
  let buffs = [];
  if (hasSkillDb && hasAbilityDb && hasBuffDb) {
    try {
      // 検査の正は build.js の validateSkillData。ここでは重複実装しない。
      const result = validateSkillData(
        JSON.parse(read('src/data/monster-skills.json')),
        JSON.parse(read('src/data/skill-abilities.json')),
        JSON.parse(read('src/data/monster-ids.json')),
        JSON.parse(read('src/data/skill-buffs.json'))
      );
      skills = result.skills;
      currentSkills = result.currentSkills;
      abilities = result.currentAbilities;
      buffs = result.buffs;
    } catch (error) {
      issues.push(...String(error.message).split('\n'));
    }
  }

  // 技アイコンの有無の正は skill-icons/ のファイル（技DBの icon 列は null 固定）
  let skillIcons = new Map();
  try { skillIcons = loadSkillIcons(REPO); } catch (error) { issues.push(error.message); }
  // 生成ページの技アイコン参照。実在するファイルだけを指し、寸法・alt・遅延読み込みを持つこと
  const checkSkillIconRefs = (rel, html) => {
    for (const match of html.matchAll(/<img class="skill-icon[^"]*"[^>]*>/g)) {
      const tag = match[0];
      const src = (tag.match(/ src="\.\.\/\.\.\/\.\.\/([^"]+)"/) || [])[1] || '';
      const id = (src.match(new RegExp(`^${SKILL_ICON_DIR}/(sk-\\d{4})\\.png$`)) || [])[1];
      if (!id || !skillIcons.has(id)) {
        issues.push(`${rel}: 存在しない技アイコンを参照している: ${src || tag}`);
        continue;
      }
      const size = skillIcons.get(id);
      if (!tag.includes(` width="${size.width}" height="${size.height}"`)) issues.push(`${rel}: ${id} のアイコンに実寸の width/height が無い`);
      if (!tag.includes(' alt=""') || !tag.includes(' loading="lazy"')) issues.push(`${rel}: ${id} のアイコンに alt="" と loading="lazy" が無い`);
    }
  };

  // 生成された血統ページと技DBの血統が一致していること
  if (!issues.length) {
    const ids = JSON.parse(read('src/data/monster-ids.json'));
    const relOfBlood = blood => {
      const monster = ids.monsters.find(entry => entry.blood === blood);
      return monster ? `monsters/${monster.monSlug}/${ids.bloodSlug[blood]}/index.html` : null;
    };
    const expected = new Set(currentSkills.map(skill => relOfBlood(skill.blood)).filter(Boolean));
    // ページに載る技だけをページ単位で引けるようにする（技能力・バフの突き合わせに使う）
    const skillsByRel = new Map();
    for (const skill of currentSkills) {
      const rel = relOfBlood(skill.blood);
      if (!rel) continue;
      if (!skillsByRel.has(rel)) skillsByRel.set(rel, []);
      skillsByRel.get(rel).push(skill);
    }
    const abilityById = new Map(abilities.map(ability => [String(ability.abilityId), ability]));
    const buffById = new Map(buffs.map(buff => [String(buff.buffId), buff]));
    const found = new Set();
    // 技アイコンの置き場。名前は <skillId>.png だけで、技DBに実在する技のものだけを置く
    if (exists(SKILL_ICON_DIR)) {
      const knownSkillIds = new Set(skills.map(skill => skill.skillId));
      for (const file of fs.readdirSync(path.join(REPO, SKILL_ICON_DIR))) {
        if (file.startsWith('.')) continue;
        const match = file.match(SKILL_ICON_FILE_PATTERN);
        if (!match) issues.push(`${SKILL_ICON_DIR}/${file}: ファイル名は <skillId>.png（例 sk-0170.png）にする`);
        else if (!knownSkillIds.has(match[1])) issues.push(`${SKILL_ICON_DIR}/${file}: 技DBに無い技のアイコン`);
      }
    }
    for (const monDir of fs.readdirSync(path.join(REPO, 'monsters'), { withFileTypes: true })) {
      if (!monDir.isDirectory()) continue;
      for (const bloodDir of fs.readdirSync(path.join(REPO, 'monsters', monDir.name), { withFileTypes: true })) {
        if (!bloodDir.isDirectory()) continue;
        const rel = `monsters/${monDir.name}/${bloodDir.name}/index.html`;
        if (exists(rel)) found.add(rel);
      }
    }
    for (const rel of expected) if (!found.has(rel)) issues.push(`技データがあるのに血統ページが無い: ${rel}`);
    for (const rel of found) if (!expected.has(rel)) issues.push(`技データが無いのに血統ページがある: ${rel}`);

    // 技表の骨格。行＝ランク・列＝間合いが崩れていないこと
    for (const rel of found) {
      const html = read(rel);
      const bloodSkills = skillsByRel.get(rel) || [];
      if (!/<table class="skill-matrix">/.test(html)) issues.push(`${rel}: skill-matrix テーブルが無い`);
      for (const range of SKILL_RANGES) {
        if (!new RegExp(`<th scope="col" class="skill-range-head [^"]+">${range}距離</th>`).test(html)) {
          issues.push(`${rel}: ${range}距離の列が無い`);
        }
      }
      // 行はランク1からその血統の最高ランクまで。それより上の空行は出さない
      const shownRanks = skillTableRanks(bloodSkills);
      for (const rank of SKILL_RANKS) {
        const has = html.includes(`>ランク${rank}</span></th>`);
        if (shownRanks.includes(rank) && !has) issues.push(`${rel}: ランク${rank}の行が無い`);
        if (!shownRanks.includes(rank) && has) issues.push(`${rel}: 技の無いランク${rank}の行が出ている（最高ランク${shownRanks.length}まで）`);
      }
      // 技アイコンはファイルがある技だけ、チップと詳細に1枚ずつ
      for (const skill of bloodSkills) {
        const expectedIcons = skillIcons.has(skill.skillId) ? 1 : 0;
        const chipIcons = html.split(`<img class="skill-icon" src="../../../${SKILL_ICON_DIR}/${skill.skillId}.png"`).length - 1;
        const detailIcons = html.split(`<img class="skill-icon skill-icon--detail" src="../../../${SKILL_ICON_DIR}/${skill.skillId}.png"`).length - 1;
        if (chipIcons !== expectedIcons || detailIcons !== expectedIcons) {
          issues.push(`${rel}: ${skill.skillId} の技アイコン チップ${chipIcons}枚・詳細${detailIcons}枚（${expectedIcons}枚ずつ必要）`);
        }
      }
      checkSkillIconRefs(rel, html);
      // 技詳細は最初からDOMに存在し hidden で隠れていること（モーダル差し込みにしない）
      const chips = (html.match(/class="skill-chip[ "]/g) || []).length;
      const details = (html.match(/class="skill-detail[^"]*" id="sk-\d{4}" hidden/g) || []).length;
      if (chips !== details) issues.push(`${rel}: 技チップ${chips}件に対し詳細行${details}件（一致必須）`);
      const closers = (html.match(/class="skill-detail-close"/g) || []).length;
      if (closers !== details) issues.push(`${rel}: 詳細行${details}件に対し閉じるボタン${closers}件（一致必須）`);
      // 開閉アニメの入れ子。overflow を持つのは clip 側だけ（inner に置くと sticky が壊れる）
      const anims = (html.match(/class="skill-detail-anim"><div class="skill-detail-clip"/g) || []).length;
      if (anims !== details) issues.push(`${rel}: 詳細行${details}件に対し開閉アニメの入れ子${anims}件（一致必須）`);
      if (!html.includes('<noscript><style>.skill-detail[hidden]{display:table-row}.skill-unique-wrap[hidden]{display:block}.skill-unique-toggle{display:none}</style></noscript>')) {
        issues.push(`${rel}: JS無効時に技詳細を開くnoscriptが無い`);
      }
      // モンスター詳細からのアンカー（./#sk-0001）で開けること
      if (!/if \(!\/\^sk-\\d\{4\}\$\/\.test\(id\)\) return;/.test(html)) {
        issues.push(`${rel}: アンカーで技を開くスクリプトが壊れている（正規表現のエスケープを確認）`);
      }
      if (!/<link rel="stylesheet" href="\.\.\/\.\.\/\.\.\/blood\.css">/.test(html)) {
        issues.push(`${rel}: blood.css を読み込んでいない`);
      }
      // 技能力の見出しは全技に出す。0件の技は見出しの下に「なし」と書く（見出しごと消さない）
      const subtitles = (html.match(/<h4 class="skill-detail-subtitle">技能力<\/h4>/g) || []).length;
      if (subtitles !== details) {
        issues.push(`${rel}: 詳細行${details}件に対し技能力見出し${subtitles}件（0件の技も見出しを出す）`);
      }
      const nones = (html.match(/<p class="skill-detail-none">なし<\/p>/g) || []).length;
      const noAbility = bloodSkills.filter(skill => !(skill.abilities || []).length).length;
      if (nones !== noAbility) {
        issues.push(`${rel}: 技能力0件の技${noAbility}件に対し「なし」表示${nones}件（一致必須）`);
      }
      // バフ・デバフは、それを起こす技能力のカードの中に出す
      const expectedBuffs = new Set();
      for (const skill of bloodSkills) {
        for (const link of skill.abilities || []) {
          const ability = abilityById.get(String(link.abilityId));
          for (const buffId of (ability && ability.buffs) || []) expectedBuffs.add(buffId);
        }
      }
      for (const buffId of expectedBuffs) {
        const buff = buffById.get(buffId);
        if (!buff) continue;
        if (!html.includes(`<span class="skill-buff-name">${buff.name}</span>`)) {
          issues.push(`${rel}: バフ「${buff.name}」の説明が出ていない`);
        }
      }
      if (/skill-buff[ "]/.test(html) && !/<div class="skill-ability-buffs">/.test(html)) {
        issues.push(`${rel}: バフ表示が技能力カードの外に出ている`);
      }
    }
  }

  // 血統共通技の全量をモンスター詳細へ出していないこと（重複コンテンツ回避）
  if (!issues.length && currentSkills.length) {
    const ids = JSON.parse(read('src/data/monster-ids.json'));
    const byId = new Map(ids.monsters.map(m => [m.id, m]));
    for (const skill of currentSkills) {
      const owners = new Set([
        ...(skill.unique ? skill.owners : []),
        ...(skill.unlockedBy || []).map(entry => String(entry.monsterId)),
        // 技そのものではなく、技についた技能力の解放元になっている場合も掲載する
        ...(skill.abilities || []).filter(link => link.unlock).map(link => String(link.unlock.monsterId)),
      ]);
      for (const monster of ids.monsters.filter(m => m.blood === skill.blood)) {
        const rel = monster.url.replace(/^\//, '');
        if (!exists(rel)) continue;
        const html = read(rel);
        const shown = html.includes(`href="./#${skill.skillId}"`);
        if (shown && !owners.has(monster.id)) {
          issues.push(`${rel}: ${skill.name} は固有技でも解放技でもないのに掲載されている`);
        }
        if (!shown && owners.has(monster.id)) {
          issues.push(`${rel}: ${skill.name} が掲載されていない`);
        }
        // 技アイコンは固有技・解放できる技の行にだけ出す（解放できる技能力の行には出さない）
        const lineIcons = html.split(`<img class="skill-icon skill-icon--line" src="../../../${SKILL_ICON_DIR}/${skill.skillId}.png"`).length - 1;
        const lineCount = (skill.unique && skill.owners.includes(monster.id) ? 1 : 0)
          + ((skill.unlockedBy || []).some(entry => String(entry.monsterId) === monster.id) ? 1 : 0);
        const expectedLineIcons = skillIcons.has(skill.skillId) ? lineCount : 0;
        if (lineIcons !== expectedLineIcons) {
          issues.push(`${rel}: ${skill.skillId} の技アイコン${lineIcons}枚（${expectedLineIcons}枚必要）`);
        }
      }
    }
    for (const monster of ids.monsters) {
      const rel = monster.url.replace(/^\//, '');
      if (exists(rel)) checkSkillIconRefs(rel, read(rel));
    }
    void byId;
  }

  if (issues.length) ng(`技DB検査FAIL ${issues.length}件: ${issues.slice(0, 5).join(' / ')}`);
  else if (!skills.length) sk(`技DBは空（血統ページ0件）。間合い ${SKILL_RANGES.join('/')} × ランク1〜${SKILL_RANKS.length}`);
  else ok(`技DBが整合（技${skills.length}件・血統ページ${new Set(skills.map(s => s.blood)).size}件・技アイコン${skillIcons.size}枚）`);
}

// ---------------------------------------------------------------- 20
head('20. 広告タグの配置');
{
  // AdSenseは「本文の乏しいページに広告枠を置くこと」を禁じている。
  // このリポジトリでは可視800字未満のページに noindex が付くため、
  // noindex を「本文が乏しい」の代理指標として使い、広告タグとの同居を禁止する。
  // 旧URL共通ページ（cards/card.html・monsters/monster.html）は検査14でも個別に見ている。
  const AD_MARK = /adsbygoogle|pagead2\.googlesyndication\.com/i;
  const NOINDEX = /<meta\b(?=[^>]*\bname=["']robots["'])(?=[^>]*\bcontent=["'][^"']*noindex)[^>]*>/i;
  const walk = (dir, out) => {
    for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (/^(\.|node_modules$|_cms$|monster$|assist-cards$|assist-abilities$)/.test(entry.name)) continue;
        walk(rel, out);
      } else if (entry.name.endsWith('.html')) out.push(rel);
    }
    return out;
  };
  const all = walk('', []);
  const adPages = all.filter(rel => AD_MARK.test(read(rel)));
  const adOnNoindex = adPages.filter(rel => NOINDEX.test(read(rel)));
  // エラーページへの広告掲載も禁止されている
  const adOn404 = exists('404.html') && AD_MARK.test(read('404.html'));

  if (adOnNoindex.length) {
    ng(`noindexページに広告タグがある ${adOnNoindex.length}件: ${adOnNoindex.slice(0, 8).join(', ')}`);
  } else {
    ok(`広告タグを持つ ${adPages.length}件はすべてindex対象（noindexページへの掲載0件）`);
  }
  if (adOn404) ng('404.htmlに広告タグがある（エラーページへの広告掲載は禁止）');
  else ok('404.htmlに広告タグなし');

  // ads.txt のパブリッシャーIDと、ページ側 client の一致
  const adsTxt = exists('ads.txt') ? read('ads.txt') : '';
  const adsPub = adsTxt.match(/pub-\d+/)?.[0] || '';
  const clients = new Set();
  for (const rel of adPages) {
    for (const m of read(rel).matchAll(/ca-(pub-\d+)/g)) clients.add(m[1]);
  }
  const mismatched = [...clients].filter(c => c !== adsPub);
  if (!adsPub) ng('ads.txt にパブリッシャーIDが無い');
  else if (mismatched.length) ng(`ads.txt(${adsPub})と一致しない広告client: ${mismatched.join(', ')}`);
  else ok(`広告clientがads.txtのID（${adsPub}）と一致（client ${clients.size}種）`);
}

// ---------------------------------------------------------------- 21
head('21. モンスター基礎データDB');
{
  // 素質・特徴・地形適性・間合い適性。DBはリポジトリ管理（技DBと同じ区分）で、CMS公開の対象外。
  // 生の値だけを持ち、評価値は build.js が src/lib/monster-basics.js の式で毎回計算する。
  const BASICS_DB = 'src/data/monster-basics.json';
  if (!exists(BASICS_DB)) {
    sk(`${BASICS_DB} が無い（任意入力。無ければセクションを出さない）`);
  } else {
    const basicsLib = require('../src/lib/monster-basics');
    const ids = JSON.parse(read('src/data/monster-ids.json'));
    let db = null;
    try { db = JSON.parse(read(BASICS_DB)); } catch (error) { ng(`${BASICS_DB} が読めない: ${error.message}`); }
    if (db) {
      const issues = basicsLib.validateMonsterBasics(db, ids);
      if (issues.length) ng(`基礎データDBの検査FAIL ${issues.length}件: ${issues.slice(0, 5).join(' / ')}`);
      else ok(`基礎データDB ${db.monsters.length}体（スキーマ・ID・列挙が整合）`);

      // DBはTSVから生成する。手で編集していないことを、TSVから再生成した結果と一致するかで確認する
      try {
        const importer = require('./import-monster-basics-tsv');
        const sources = importer.collectSourceFiles();
        const rebuilt = importer.buildDb(sources, ids);
        if (rebuilt.errors.length) ng(`基礎データTSVの検査FAIL ${rebuilt.errors.length}件: ${rebuilt.errors.slice(0, 5).join(' / ')}`);
        else if (JSON.stringify(rebuilt.db) !== JSON.stringify(db)) ng(`${BASICS_DB} がTSVと一致しない（scripts/import-monster-basics-tsv.js を実行すること）`);
        else ok(`基礎データDBは _source のTSV ${sources.length}枚と一致`);
      } catch (error) {
        ng(`基礎データTSVの再生成に失敗: ${error.message}`);
      }

      // 評価式の期待値（較正した6体）。式を変えたときは docs/monster-basics-design.md と一緒に更新する
      const expected = { '3290': { range: 4.5 }, '3151': { range: 3.5, terrain: 3.2 }, '2690': { range: 4.2, terrain: 3.5 } };
      const scoreIssues = [];
      for (const [id, want] of Object.entries(expected)) {
        const entry = db.monsters.find(item => item.id === id);
        if (!entry) continue;
        if (want.range != null && basicsLib.scoreRange(entry.range) !== want.range) scoreIssues.push(`${id} 間合い ${basicsLib.scoreRange(entry.range)}≠${want.range}`);
        if (want.terrain != null && basicsLib.scoreTerrain(entry.terrain) !== want.terrain) scoreIssues.push(`${id} 地形 ${basicsLib.scoreTerrain(entry.terrain)}≠${want.terrain}`);
      }
      if (scoreIssues.length) ng(`評価式が較正値と一致しない: ${scoreIssues.join(', ')}`);
      else ok('評価式が較正値（ワルキューレ4.5・メレンゲ3.5/3.2・タマモノマエ4.2/3.5）と一致');

      // 生成ページとの整合：登録済みは「基礎データ」セクションがあり、未登録には無い
      const registered = new Set(db.monsters.map(entry => entry.id));
      const missing = [];
      const unexpected = [];
      for (const monster of ids.monsters) {
        const rel = monster.url.replace(/^\//, '');
        if (!exists(rel)) continue;
        const has = /<h2 class="section-title">基礎データ<\/h2>/.test(read(rel));
        if (registered.has(monster.id) && !has) missing.push(monster.id);
        if (!registered.has(monster.id) && has) unexpected.push(monster.id);
      }
      if (missing.length) ng(`登録済みなのに基礎データが出ていない詳細ページ ${missing.length}件: ${missing.slice(0, 5).join(', ')}（node build.js を実行）`);
      else if (unexpected.length) ng(`未登録なのに基礎データが出ている詳細ページ ${unexpected.length}件: ${unexpected.slice(0, 5).join(', ')}`);
      else ok(`基礎データセクションは登録済み${registered.size}体の詳細ページだけに出ている`);

      // CMS公開の境界：CMSのソース・生成物の集合にこのDBを入れない（CMS公開で上書き・削除されないこと）
      const guard = read('scripts/verify-cms-source.js');
      if (guard.includes(BASICS_DB)) ng(`${BASICS_DB} が verify-cms-source.js のCMS対象に含まれている`);
      else ok(`${BASICS_DB} はCMS公開の対象外（リポジトリ管理）`);
    }
  }
}

// ---------------------------------------------------------------- 22
head('22. 能力スコアリング（説明文パーサ）');
{
  // 語彙の正は src/lib/ability-parser.js。テストが合意ルール（上位段階のみ評価・ヒット数と回数制限の区別）を固定する
  if (!exists('scripts/test-ability-parser.js')) ng('能力パーサのテストがない');
  else {
    const result = childProcess.spawnSync(process.execPath, ['scripts/test-ability-parser.js'], { cwd: REPO, encoding: 'utf8' });
    if (result.status !== 0) ng(`能力パーサテストFAIL: ${(result.stderr || result.stdout).trim().split('\n').slice(0, 5).join(' / ')}`);
    else ok('能力パーサは系列の評価対象・適用条件/技条件/状況条件・ヒット数と回数制限・ステ上昇の分類を固定');
  }
  // 評価式のテストが、管理者と合意した値と強弱の関係（docs/ability-scoring-design.md 3-1）を固定する
  if (!exists('scripts/test-ability-score.js')) ng('能力評価式のテストがない');
  else {
    const result = childProcess.spawnSync(process.execPath, ['scripts/test-ability-score.js'], { cwd: REPO, encoding: 'utf8' });
    if (result.status !== 0) ng(`能力評価式テストFAIL: ${(result.stderr || result.stdout).trim().split('\n').slice(0, 5).join(' / ')}`);
    else ok('能力評価式は合意した値と強弱の関係（完全回避＞必中、重ねがけ＞序、リッピーカット＞リッピーゾーン等）を固定');
  }
  // ability-scores.json は build.js の生成物。rubric・パーサ・能力DBを変えたら node build.js で作り直す
  if (!exists('src/data/ability-scores.json')) ng('src/data/ability-scores.json がない（node build.js で生成）');
  else {
    try {
      const { computeAbilityScores } = require(path.join(REPO, 'src/lib/ability-score'));
      const expected = computeAbilityScores({
        abilities: JSON.parse(read('src/data/assist-abilities.json')).abilities,
        cards: JSON.parse(read('src/data/assist-cards.json')).cards,
        rubric: JSON.parse(read('src/data/ability-rubric.json')),
        parser: require(path.join(REPO, 'src/lib/ability-parser')),
      });
      const actual = JSON.parse(read('src/data/ability-scores.json'));
      if (JSON.stringify(actual.abilities) !== JSON.stringify(expected.rows) || JSON.stringify(actual.tierCut) !== JSON.stringify(expected.cut)) {
        ng('src/data/ability-scores.json が評価式・rubric・能力DBと一致しない（node build.js を実行）');
      } else {
        ok(`ability-scores.json は最新（評価対象 ${expected.rows.length}件・${expected.groups}種）`);
      }
    } catch (error) { ng(`ability-scores.json の照合に失敗: ${error.message}`); }
  }
  // モンスター詳細の「相性のいいアシスト能力」（build-spec 5-12）：5件以下・番号なし・発売が新しい順、セクションの並び
  if (!exists('scripts/test-ability-recommend.js')) ng('相性のいいアシスト能力の選び方のテストがない');
  else {
    const result = childProcess.spawnSync(process.execPath, ['scripts/test-ability-recommend.js'], { cwd: REPO, encoding: 'utf8' });
    if (result.status !== 0) ng(`相性のいいアシスト能力テストFAIL: ${(result.stderr || result.stdout).trim().split('\n').slice(0, 5).join(' / ')}`);
    else ok('相性のいいアシスト能力の選び方（イベントのみ・状態変化除外・主血統・技条件・上位5件・発売が新しい順）を固定');
  }
  try {
    // セクションの並びは検査27で見る（P-008-1 で並びを変更）
    const cardDates = new Map(JSON.parse(read('src/data/assist-cards.json')).cards.map(card => [card.cardId, card.releasedAt || '']));
    const bad = [];
    const cardHtml = new Map();
    let withSection = 0;
    for (const monster of JSON.parse(read('src/data/monster-ids.json')).monsters) {
      const relative = monster.url.replace(/^\//, '');
      if (!exists(relative)) continue;
      const html = read(relative);
      const section = html.match(/<h2 class="section-title">相性のいいアシスト能力<\/h2>[\s\S]*?<\/ul>/);
      if (!section) continue;
      withSection++;
      const items = [...section[0].matchAll(/<li class="skill-line">/g)].length;
      if (items < 1 || items > 5) bad.push(`${monster.id} 能力${items}件`);
      if (/<ol\b|\d+位|No\.\d/.test(section[0])) bad.push(`${monster.id} 番号付き`);
      // 効果の本文は出さず、能力名からカード詳細のその能力の位置へリンクする（P-007-③・2026-11-15）
      if (section[0].includes('skill-line-abilities')) bad.push(`${monster.id} 能力の効果の本文（skill-line-abilities）がある`);
      for (const match of section[0].matchAll(/href="(?:\.\.\/)*cards\/([^"#]+)\.html#([^"]+)"/g)) {
        const cardPath = `cards/${match[1]}.html`;
        if (!cardHtml.has(cardPath)) cardHtml.set(cardPath, exists(cardPath) ? read(cardPath) : '');
        if (!cardHtml.get(cardPath).includes(`id="${match[2]}"`)) bad.push(`${monster.id} ${cardPath}#${match[2]} のアンカーが無い`);
      }
      const dates = [...section[0].matchAll(/cards\/([^"]+)\.html/g)].map(match => cardDates.get(match[1]) || '');
      if (dates.some((date, i) => i > 0 && date > dates[i - 1])) bad.push(`${monster.id} 発売が新しい順でない`);
    }
    if (bad.length) ng(`モンスター詳細の相性のいいアシスト能力が仕様と不一致 ${bad.length}件: ${bad.slice(0, 5).join(' / ')}`);
    else ok(`モンスター詳細の相性のいいアシスト能力 ${withSection}体（各5件以下・番号なし・発売が新しい順・効果の本文なし・能力名のアンカーあり）`);
  } catch (error) { ng(`相性のいいアシスト能力の検査に失敗: ${error.message}`); }
  // 基礎データのある体だけ、能力ごとの一文と導入文をその体の素質・間合いから書く（build-spec 5-12・2026-09-28）
  if (!exists('scripts/test-ability-fit-note.js')) ng('相性のいいアシスト能力の一文のテストがない');
  else {
    const result = childProcess.spawnSync(process.execPath, ['scripts/test-ability-fit-note.js'], { cwd: REPO, encoding: 'utf8' });
    if (result.status !== 0) ng(`相性のいいアシスト能力の一文テストFAIL: ${(result.stderr || result.stdout).trim().split('\n').slice(0, 5).join(' / ')}`);
    else ok('相性のいいアシスト能力の一文（素質の結び方・間合い・ページ内の重複なし・導入文・description）を固定');
  }
  try {
    const basicsById = new Map(JSON.parse(read('src/data/monster-basics.json')).monsters.map(entry => [entry.id, entry]));
    const TALENT_KEY = { ライフ: 'life', ちから: 'power', かしこさ: 'wisdom', 命中: 'accuracy', 回避: 'evasion', 丈夫さ: 'defense' };
    const RANGE_KEY = { 遠: 'far', 中: 'mid', 近: 'near', 零: 'zero' };
    const DEFAULT_LEAD = 'が発動できる、アシストカードのイベントで獲得できる能力です。';
    const ORDER_NOTE = '<p class="basics-note">※新しいカードの能力から並べています。</p>';
    const bad = [];
    let noted = 0;
    for (const monster of JSON.parse(read('src/data/monster-ids.json')).monsters) {
      const relative = monster.url.replace(/^\//, '');
      if (!exists(relative)) continue;
      const section = read(relative).match(/<h2 class="section-title">相性のいいアシスト能力<\/h2>[\s\S]*?<\/ul>/);
      if (!section) continue;
      const basics = basicsById.get(monster.id);
      if (!read(relative).includes(ORDER_NOTE)) bad.push(`${monster.id} 並び順の注記（※）が無い`);
      const notes = [...section[0].matchAll(/<li class="skill-section-lead ability-fit-note">▲ ([^<]*)<\/li>/g)].map(match => match[1]);
      const lead = (section[0].match(/<p class="skill-section-lead">([^<]*)<\/p>/) || [])[1] || '';
      if (!basics) {
        if (notes.length) bad.push(`${monster.id} 基礎データが無いのに一文がある`);
        if (!lead.includes(DEFAULT_LEAD)) bad.push(`${monster.id} 基礎データが無いのに導入文が従来と違う`);
        continue;
      }
      noted++;
      if (lead.includes(DEFAULT_LEAD)) bad.push(`${monster.id} 導入文が従来の定型文のまま`);
      if (new Set(notes).size !== notes.length) bad.push(`${monster.id} 同じ一文が2回ある`);
      // 数値はその体の基礎データと一致する。言い回しが3通りあるので、文（。区切り）ごとに
      // 「素質±N%」がその文に出る素質名のどれかと一致すること、「遠B」のような間合いとランクが基礎データと一致することを見る
      for (const sentence of [...notes, lead].join('').split('。')) {
        for (const match of sentence.matchAll(/素質(?:は|が低め（|が高い（|が)?([+-]?\d+)%/g)) {
          const labels = Object.keys(TALENT_KEY).filter(label => sentence.includes(label));
          if (basics.talent && !labels.some(label => basics.talent[TALENT_KEY[label]] === Number(match[1]))) bad.push(`${monster.id} 「${sentence}」の素質が不一致`);
        }
        for (const match of sentence.matchAll(/ガッツ回復力(?:は|が)?(M|SS|S|A|B|C|D|E|F|G)(?![A-Z])/g)) {
          if (basics.gutsRecovery !== match[1]) bad.push(`${monster.id} ガッツ回復力${match[1]} が基礎データと不一致`);
        }
        for (const match of sentence.matchAll(/([遠中近零])(M|SS|S|A|B|C|D|E|F|G)(?![A-Z])/g)) {
          if (basics.range && basics.range[RANGE_KEY[match[1]]] !== match[2]) bad.push(`${monster.id} ${match[0]} が間合い適性と不一致`);
        }
      }
      if (/です|ます|ましょう/.test([...notes, lead].join(''))) bad.push(`${monster.id} です・ます調が混ざっている`);
      if (/この体/.test([...notes, lead].join(''))) bad.push(`${monster.id} 「この体」を使っている（「6項目で」に統一）`);
    }
    if (bad.length) ng(`相性のいいアシスト能力の一文が仕様と不一致 ${bad.length}件: ${bad.slice(0, 5).join(' / ')}`);
    else ok(`相性のいいアシスト能力の一文：基礎データのある${noted}体だけに出し、数値は基礎データと一致・ページ内の重複なし`);
  } catch (error) { ng(`相性のいいアシスト能力の一文の検査に失敗: ${error.message}`); }
  // ルーブリックと上書きは JSON として読め、上書きの abilityId は実在する
  for (const file of ['src/data/ability-rubric.json', 'src/data/ability-overrides.json']) {
    if (!exists(file)) { ng(`${file} がない`); continue; }
    try { JSON.parse(read(file)); ok(`${file} はJSONとして読める`); } catch (error) { ng(`${file} が読めない: ${error.message}`); }
  }
  if (exists('src/data/ability-overrides.json') && exists('src/data/assist-abilities.json')) {
    try {
      const ids = new Set(JSON.parse(read('src/data/assist-abilities.json')).abilities.map(a => String(a.abilityId)));
      const overrides = JSON.parse(read('src/data/ability-overrides.json')).overrides || {};
      const unknown = Object.keys(overrides).filter(id => !ids.has(id));
      if (unknown.length) ng(`ability-overrides.json に無い abilityId: ${unknown.slice(0, 5).join(', ')}`);
      else ok(`ability-overrides.json の上書き ${Object.keys(overrides).length}件はすべて実在の能力`);
    } catch (error) { ng(`ability-overrides.json の照合に失敗: ${error.message}`); }
  }
}

// ---------------------------------------------------------------- 23
// 手書き記事の構造化データとllms.txt（P-002）。build.jsが生成しないので、
// 記事の改名・見出し変更・URL変更でJSON-LDやllms.txtだけが古く残るのをここで止める。
head('23. 手書き記事の構造化データとllms.txt');
{
  const SITE_URL = 'https://line-monster-farm-tetteikouryaku.com';
  const ARTICLE_PAGES = [
    'ikusei/grand-slam-chorenzen.html', 'ikusei/grand-slam.html', 'ikusei/hiden-kouka.html',
    'ikusei/hiden.html', 'ikusei/lord-of-masters.html', 'ikusei/road-hiden.html',
    'ikusei/sogo-ikusei.html', 'ikusei/sogo.html', 'ikusei/solomon.html',
    'ikusei/story-torble.html', 'ikusei/eiyu-tensho.html', 'beginner.html', 'newbie.html', 'reroll.html',
  ];
  const stripTags = s => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const bad = [];
  for (const file of ARTICLE_PAGES) {
    if (!exists(file)) { bad.push(`${file}: ファイルがない`); continue; }
    const html = read(file);
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    const items = [];
    for (const [, body] of blocks) {
      try { items.push(JSON.parse(body)); } catch (error) { bad.push(`${file}: JSON-LDが読めない（${error.message}）`); }
    }
    const url = `${SITE_URL}/${file}`;
    const article = items.find(item => item['@type'] === 'Article');
    const crumbs = items.find(item => item['@type'] === 'BreadcrumbList');
    if (!article) bad.push(`${file}: Articleがない`);
    else {
      // 見出しは本文のh1（絵文字を除く）から始まること。副題つきは「h1 副題」
      const h1 = stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '')
        .replace(/^[^\p{L}\p{N}]+/u, '');
      if (!h1 || !String(article.headline || '').startsWith(h1)) bad.push(`${file}: headline「${article.headline}」が本文のh1「${h1}」と不一致`);
      if (article.mainEntityOfPage !== url) bad.push(`${file}: mainEntityOfPageがURLと不一致`);
      if (!article.author || article.author['@type'] !== 'Person' || !article.author.name) bad.push(`${file}: authorがPersonでない`);
      if (!article.publisher || article.publisher['@type'] !== 'Organization') bad.push(`${file}: publisherがOrganizationでない`);
      const dateRe = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRe.test(article.datePublished || '') || !dateRe.test(article.dateModified || '')
        || article.dateModified < article.datePublished) bad.push(`${file}: datePublished/dateModifiedが不正`);
    }
    if (!crumbs) bad.push(`${file}: BreadcrumbListがない`);
    else {
      const list = crumbs.itemListElement || [];
      if (!list.length || list[list.length - 1].item !== url) bad.push(`${file}: パンくずの末尾がURLと不一致`);
    }
    if (!html.includes(`<link rel="canonical" href="${url}">`)) bad.push(`${file}: canonicalがURLと不一致`);
  }
  if (bad.length) ng(`手書き記事のJSON-LDが不正 ${bad.length}件: ${bad.slice(0, 5).join(' / ')}`);
  else ok(`手書き記事${ARTICLE_PAGES.length}本のArticle・BreadcrumbListはJSONとして読め、見出し・URLが本文と一致`);

  if (!exists('llms.txt')) ng('llms.txt がない');
  else {
    const text = read('llms.txt');
    const links = [...text.matchAll(/\]\((https:\/\/line-monster-farm-tetteikouryaku\.com\/[^)\s]*)\)/g)].map(m => m[1]);
    const toFile = link => {
      const rel = link.slice(SITE_URL.length + 1);
      return rel === '' || rel.endsWith('/') ? `${rel}index.html` : rel;
    };
    const missing = links.filter(link => !exists(toFile(link)));
    if (!links.length) ng('llms.txt にサイト内リンクがない');
    else if (missing.length) ng(`llms.txt のリンク先が無い ${missing.length}件: ${missing.slice(0, 5).join(', ')}`);
    else ok(`llms.txt のサイト内リンク ${links.length}件はすべて実在`);
    // 血統ページはbuild.jsが技DBから増やす。llms.txtは手書きなので、載せ忘れはWARNで知らせる
    const bloodPages = fs.readdirSync(path.join(REPO, 'monsters'), { withFileTypes: true })
      .filter(d => d.isDirectory())
      .flatMap(d => fs.readdirSync(path.join(REPO, 'monsters', d.name), { withFileTypes: true })
        .filter(b => b.isDirectory() && exists(`monsters/${d.name}/${b.name}/index.html`))
        .map(b => `monsters/${d.name}/${b.name}/`));
    const unlisted = bloodPages.filter(p => !links.includes(`${SITE_URL}/${p}`));
    if (unlisted.length) wn(`llms.txt に未掲載の血統ページ ${unlisted.length}件: ${unlisted.slice(0, 5).join(', ')}（手で追記する）`);
    else ok(`血統ページ ${bloodPages.length}件はすべて llms.txt に掲載`);
  }
}

head('24. 血統アイコンの選択枠と階層リンク（P-004）');
{
  // build-spec 5-13。monsters.html・モン類ページ・血統ページは同じ部品（renderBloodPicker）を使う
  const issues = [];
  const ids = JSON.parse(read('src/data/monster-ids.json'));
  const bloodsByMon = new Map();
  for (const blood of ids.bloodOrder) {
    const member = ids.monsters.find(m => m.blood === blood);
    if (!member) continue;
    if (!bloodsByMon.has(member.monSlug)) bloodsByMon.set(member.monSlug, []);
    bloodsByMon.get(member.monSlug).push(member.bloodSlug);
  }
  const allBloods = MON_ORDER.flatMap(monSlug => bloodsByMon.get(monSlug) || []);
  const pickerSlugs = html => [...html.matchAll(/<img class="blood-picker-icon" src="[^"]*img\/blood\/128\/([a-z]+)\.jpg" alt="([^"]*)" width="\d+" height="\d+"/g)]
    .map(m => (m[2] ? m[1] : `${m[1]}(alt無し)`));
  // CSSは style.css の共通部品の節に置き、使うページで追加の読み込みを要らなくする
  if (!/\.blood-picker-grid \{/.test(read('style.css'))) issues.push('style.css に共通部品「血統アイコン枠」の節が無い');
  // 表示用の軽い版（128px）は元PNGと別に置く。34枚の合計は200KB以下（build-spec 5-13）
  let smallBytes = 0;
  for (const slug of allBloods) {
    if (!exists(`img/blood/${slug}.png`)) issues.push(`血統アイコンの元画像が無い: img/blood/${slug}.png`);
    if (!exists(`img/blood/128/${slug}.jpg`)) issues.push(`表示用の血統アイコンが無い: img/blood/128/${slug}.jpg`);
    else smallBytes += fs.statSync(path.join(REPO, `img/blood/128/${slug}.jpg`)).size;
  }
  // モン類・オーラのアイコン（ゲーム画面から切り抜いた固定の画像）
  for (const monSlug of MON_ORDER) if (!exists(`img/mon-type/${monSlug}.png`)) issues.push(`モン類アイコンが無い: img/mon-type/${monSlug}.png`);
  for (const aura of ['red', 'blue', 'yellow', 'green', 'white', 'black']) if (!exists(`img/aura/${aura}.png`)) issues.push(`オーラアイコンが無い: img/aura/${aura}.png`);
  // トップの「モン類から探す」は build.js が生成し、体数は所属の実数
  // 準備中（monsters-editorial.json の hidden: true）の体はページにも体数にも出さない
  const hiddenMonsterIds = new Set(Object.values(JSON.parse(read('src/data/monsters-editorial.json')).monsters)
    .filter(entry => entry && entry.hidden === true).map(entry => String(entry.id)));
  const top = read('index.html');
  const topNav = top.slice(top.indexOf('<!-- BUILD:MON-TYPE-NAV:START -->'), top.indexOf('<!-- BUILD:MON-TYPE-NAV:END -->'));
  for (const monSlug of MON_ORDER) {
    const count = ids.monsters.filter(m => m.monSlug === monSlug && !hiddenMonsterIds.has(m.id)).length;
    if (count && !new RegExp(`href="monsters/${monSlug}/"[\\s\\S]*?（${count}体）`).test(topNav)) issues.push(`index.html: モン類から探すの ${monSlug} が無いか体数が実数（${count}体）と違う`);
  }
  if (smallBytes > 200 * 1024) issues.push(`表示用の血統アイコン${allBloods.length}枚の合計が200KBを超えた（${Math.round(smallBytes / 1024)}KB）`);
  const index = read('monsters.html');
  const indexPicker = index.slice(index.indexOf('<!-- BUILD:BLOOD-PICKER:START -->'), index.indexOf('<!-- BUILD:BLOOD-PICKER:END -->'));
  if (indexPicker.length < 50) issues.push('monsters.html: 血統から探すの生成マーカーが無いか空');
  else if (pickerSlugs(indexPicker).join(',') !== allBloods.join(',')) issues.push('monsters.html: 血統の枠がモン類順・BLOOD_ORDER順の全血統と一致しない');
  if (index.indexOf('<!-- BUILD:BLOOD-PICKER:START -->') > index.indexOf('<!-- BUILD:MONSTER-CARDS:START -->')) issues.push('monsters.html: 血統から探すがカード一覧より後ろにある');
  for (const [monSlug, slugs] of bloodsByMon) {
    const rel = `monsters/${monSlug}/index.html`;
    if (!exists(rel)) { issues.push(`所属があるのにモン類ページが無い: ${rel}`); continue; }
    const html = read(rel);
    if (pickerSlugs(html).join(',') !== slugs.join(',')) issues.push(`${rel}: 血統の枠がそのモン類の血統と一致しない`);
    for (const slug of slugs) if (!html.includes(`id="blood-${slug}"`)) issues.push(`${rel}: 血統見出しのアンカー #blood-${slug} が無い`);
  }
  // monsters/ 以下の生成ページは、モン類・血統ページへ canonical と同じ末尾スラッシュの形でリンクする
  const walk = dir => fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })
    .flatMap(d => (d.isDirectory() ? walk(`${dir}/${d.name}`) : d.name.endsWith('.html') ? [`${dir}/${d.name}`] : []));
  for (const rel of walk('monsters')) {
    const html = read(rel);
    for (const m of html.matchAll(/href="([^"#]*index\.html)(?:#[^"]*)?"/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
      if (target.startsWith('monsters/')) { issues.push(`${rel}: ${m[1]} は末尾スラッシュの形にする`); break; }
    }
    const depth = rel.split('/').length;
    if (depth === 4 && rel.endsWith('/index.html')) {
      if (!/<h1 class="page-title blood-page-title"><img class="blood-title-icon" src="\.\.\/\.\.\/\.\.\/img\/blood\/128\/[a-z]+\.jpg"/.test(html)) issues.push(`${rel}: 見出しに血統アイコンが無い`);
      if (!html.includes('aria-current="page"')) issues.push(`${rel}: 関連ページの血統の枠に今の血統の印が無い`);
    }
  }
  if (issues.length) ng(`血統の枠・階層リンクの検査FAIL ${issues.length}件: ${issues.slice(0, 5).join(' / ')}`);
  else ok(`血統の枠は monsters.html・モン類${bloodsByMon.size}本・血統ページで全${allBloods.length}血統と一致し、階層リンクは末尾スラッシュの形`);
}

// ---------------------------------------------------------------- 25
// lastmod は「可視テキストが最後に変わった日」（build-spec 5-4・P-005）。ビルド日の一律付与は Google に無視される。
// 保存したハッシュと今のファイルを比べ、中身が変わったのに日付が進んでいない（build.js を回していない）ものも落とす
head('25. sitemap.xml の lastmod');
{
  const sitemapLastmod = require('../src/lib/sitemap-lastmod');
  const SITE = 'https://line-monster-farm-tetteikouryaku.com';
  if (!exists('sitemap.xml') || !exists(sitemapLastmod.LASTMOD_FILE)) {
    ng(`sitemap.xml または ${sitemapLastmod.LASTMOD_FILE} がない`);
  } else {
    const blocks = [...read('sitemap.xml').matchAll(/<url>([\s\S]*?)<\/url>/g)].map(match => match[1]);
    const today = sitemapLastmod.jstDate(new Date());
    let stored = {};
    try {
      stored = sitemapLastmod.parseLastmodJson(read(sitemapLastmod.LASTMOD_FILE));
    } catch (error) {
      ng(`${sitemapLastmod.LASTMOD_FILE} を読めない: ${error.message}`);
    }
    const shape = [];
    const future = [];
    const mismatch = [];
    const stale = [];
    const keys = new Set();
    for (const block of blocks) {
      const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1] || '';
      const values = [...block.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map(match => match[1]);
      if (values.length !== 1 || !sitemapLastmod.DATE_PATTERN.test(values[0])) { shape.push(loc); continue; }
      if (values[0] > today) future.push(`${loc}（${values[0]}）`);
      const key = loc.startsWith(`${SITE}/`) ? sitemapLastmod.locToKey(loc, SITE) : loc;
      keys.add(key);
      const entry = stored[key];
      if (!entry || entry.lastmod !== values[0]) { mismatch.push(loc); continue; }
      const file = sitemapLastmod.keyToFile(key);
      if (exists(file) && sitemapLastmod.contentHash(read(file)) !== entry.hash) stale.push(file);
    }
    const extra = Object.keys(stored).filter(key => !keys.has(key));
    if (shape.length) ng(`lastmod が1つの YYYY-MM-DD になっていないURL ${shape.length}件: ${shape.slice(0, 5).join(', ')}`);
    else ok(`sitemap の全${blocks.length}URLに lastmod（YYYY-MM-DD）が1つずつある`);
    if (future.length) ng(`lastmod が今日（JST ${today}）より未来 ${future.length}件: ${future.slice(0, 5).join(', ')}`);
    else ok(`未来の lastmod なし（JST ${today} まで）`);
    if (mismatch.length || extra.length) {
      ng(`sitemap.xml と ${sitemapLastmod.LASTMOD_FILE} が不一致（sitemap側 ${mismatch.length}件・JSONだけにある ${extra.length}件）: ${mismatch.concat(extra).slice(0, 5).join(', ')}`);
    } else ok(`sitemap.xml の lastmod は ${sitemapLastmod.LASTMOD_FILE} と全件一致`);
    if (stale.length) ng(`可視テキストが変わったのに lastmod が進んでいない ${stale.length}件（node build.js を実行）: ${stale.slice(0, 5).join(', ')}`);
    else ok('全URLの可視テキストが保存したハッシュと一致（中身が変わったページは lastmod も進んでいる）');
    // 公開経路3本（CMSモンスター・アシスト・ガチャ）が build 後の差分としてこのJSONを許可していること
    const verifiers = ['scripts/verify-cms-source.js', 'scripts/verify-assist-source.js', 'scripts/verify-gacha-source.js'];
    const notAllowed = verifiers.filter(file => !exists(file) || !read(file).includes(`'${sitemapLastmod.LASTMOD_FILE}'`));
    if (notAllowed.length) ng(`build 後の生成物として ${sitemapLastmod.LASTMOD_FILE} を許可していない公開経路: ${notAllowed.join(', ')}`);
    else ok(`公開経路${verifiers.length}本が ${sitemapLastmod.LASTMOD_FILE} を生成物として許可`);
  }
}

// ---------------------------------------------------------------- 26
head('26. 秘伝効果一覧の表が静的HTMLにある（P-006 #7）');
if (!exists('ikusei/hiden-kouka.html') || !exists('src/data/hiden-kouka.json')) sk('ikusei/hiden-kouka.html または src/data/hiden-kouka.json がない');
else {
  try {
    const { renderHidenKoukaPage, countItems } = require('../src/lib/hiden-kouka');
    const data = JSON.parse(read('src/data/hiden-kouka.json'));
    const html = read('ikusei/hiden-kouka.html');
    const rows = (html.match(/<tr data-item\b/g) || []).length;
    if (rows !== countItems(data)) ng(`秘伝効果一覧の表の行が ${rows}件（JSONは ${countItems(data)}件）。node build.js を実行`);
    else ok(`秘伝効果一覧の表 ${rows}件が HTML に入っている`);
    if (renderHidenKoukaPage(html, data) !== html) ng('ikusei/hiden-kouka.html の表が src/data/hiden-kouka.json と一致しない（表を手で直さず JSON を直して node build.js）');
    else ok('秘伝効果一覧の表は src/data/hiden-kouka.json から生成したものと一致');
    if (/\.innerHTML\s*=/.test(html)) ng('秘伝効果一覧の JS が innerHTML で表を作っている（JS は並べ替え・絞り込みだけ）');
    else ok('秘伝効果一覧の JS は表を作らない（並べ替え・絞り込みだけ）');
  } catch (error) { ng(`秘伝効果一覧の検査に失敗: ${error.message}`); }
}

// ---------------------------------------------------------------- 27
// 詳細ページの節の順番（P-008-1・P-008-2・build-spec 5-2）。その体だけの中身（モンスター図鑑・評価解説）を上へ、
// ほかのページと共通の部分（相性のいいアシスト能力・種の技・同じ血統）を下へ置く。
// 全部の体に解説がそろうと「解説なし」は0件になるので、0件でもFAILにしない（P-012）
head('27. モンスター詳細ページの h2 の順番');
{
  const ORDER = [
    ['基礎データ', title => title === '基礎データ'],
    ['モンスター図鑑', title => title === 'モンスター図鑑'], // 基礎データの無い体だけ。ふだんは基礎データ枠の中の h3（P-008-4）
    ['評価解説', title => title === '評価解説'],
    ['適性データ', title => title === '適性データ'],
    ['固有技', title => title === '固有技'],
    ['<名前>のレア度上昇で解放できる技', title => title.endsWith('のレア度上昇で解放できる技')],
    ['<名前>のレア度上昇で解放できる技能力', title => title.endsWith('のレア度上昇で解放できる技能力')],
    ['相性のいいアシスト能力', title => title === '相性のいいアシスト能力'],
    ['<血統>種の技', title => title.endsWith('種の技')],
    ['同じ血統のモンスター', title => title === '同じ血統のモンスター'],
    ['登場ガチャ', title => title === '登場ガチャ'],
    ['おすすめ編成', title => title === 'おすすめ編成'], // 関連リンクの直前（P-008-4）
    ['関連リンク', title => title === '関連リンク'],
  ];
  const files = [];
  if (exists('monsters')) {
    for (const mon of fs.readdirSync(path.join(REPO, 'monsters'), { withFileTypes: true })) {
      if (!mon.isDirectory()) continue;
      for (const blood of fs.readdirSync(path.join(REPO, 'monsters', mon.name), { withFileTypes: true })) {
        if (!blood.isDirectory()) continue;
        for (const name of fs.readdirSync(path.join(REPO, 'monsters', mon.name, blood.name))) {
          if (/^\d{4}\.html$/.test(name)) files.push(`monsters/${mon.name}/${blood.name}/${name}`);
        }
      }
    }
  }
  if (!files.length) sk('モンスター詳細ページがない');
  else {
    const bad = [];
    let withExpl = 0, withoutExpl = 0;
    for (const file of files) {
      const titles = [...read(file).matchAll(/<h2 class="section-title">([^<]*)<\/h2>/g)].map(match => match[1].trim());
      const ranks = titles.map(title => ORDER.findIndex(([, test]) => test(title)));
      const unknown = titles.filter((title, index) => ranks[index] < 0);
      const outOfOrder = ranks.some((rank, index) => index > 0 && rank <= ranks[index - 1]);
      if (unknown.length || outOfOrder || titles[titles.length - 1] !== '関連リンク') {
        bad.push(`${file}（${titles.join(' → ')}）`);
        continue;
      }
      if (titles.includes('評価解説')) withExpl++; else withoutExpl++;
    }
    if (bad.length) ng(`詳細ページの h2 が決めた順番（${ORDER.map(([label]) => label).join(' → ')}）になっていない ${bad.length}件: ${bad.slice(0, 3).join(' / ')}`);
    else ok(`詳細ページ ${files.length}件の h2 が決めた順番どおり（評価解説あり ${withExpl}件・なし ${withoutExpl}件）`);
    if (!withExpl) ng(`解説ありの詳細ページを検査できていない（あり ${withExpl}件・なし ${withoutExpl}件）`);
    else ok(`解説ありの詳細ページ ${withExpl}件を検査した（解説なしは ${withoutExpl}件）`);
  }
}

// ---------------------------------------------------------------- 28
// モンスター図鑑（P-008-2・P-008-4・build-spec 5-14）。JSONはCMSの monster_zukan シートからGASが書き出す。
// JSONが規則（src/lib/monster-zukan.js）どおりの形であること、図鑑データのある体のページにだけ節があり、
// 文章が全文そのまま引用され、出典が付いていること
head('28. モンスター図鑑（図鑑の文章・運営者の育成記録）');
{
  const ZUKAN_DB = 'src/data/monster-zukan.json';
  if (!exists(ZUKAN_DB)) {
    sk(`${ZUKAN_DB} が無い（任意入力。無ければ節を出さない）`);
  } else {
    let db = null;
    try { db = JSON.parse(read(ZUKAN_DB)); } catch (error) { ng(`${ZUKAN_DB} が読めない: ${error.message}`); }
    if (db) {
      try {
        const zukanLib = require('../src/lib/monster-zukan');
        const normalized = zukanLib.normalizeDb(db, JSON.parse(read('src/data/monster-ids.json')), ZUKAN_DB);
        if (normalized.errors.length) ng(`図鑑DBの規則の検査FAIL ${normalized.errors.length}件: ${normalized.errors.slice(0, 5).join(' / ')}`);
        else if (JSON.stringify(normalized.db) !== JSON.stringify(db)) ng(`${ZUKAN_DB} の形が規則と違う（並び順・項目・note。CMSの公開で書き出したものか確かめる）`);
        else ok(`図鑑DB ${db.monsters.length}体は規則どおり（ID順・1体1件・note もCMSの書き出しと同じ）`);
      } catch (error) { ng(`図鑑DBの検査に失敗: ${error.message}`); }
      for (const gone of ['src/data/_source/monster-zukan.tsv', 'scripts/import-monster-zukan-tsv.js']) {
        if (exists(gone)) ng(`${gone} が残っている（図鑑の正はCMSのシート。P-008-4で撤去）`);
      }
      if (!read('scripts/verify-cms-source.js').includes(`'${ZUKAN_DB}'`)) ng(`${ZUKAN_DB} がCMSモンスター公開の許可リストに無い`);
      // GASが書き出す note はリポジトリの規則と同じ文字列（違うと公開のたびに検査28の形の比較がFAILする）
      const gasZukan = exists('_cms/gas/70_zukan.gs') ? read('_cms/gas/70_zukan.gs') : '';
      if (!gasZukan.includes(`var ZUKAN_NOTE = '${require('../src/lib/monster-zukan').NOTE}';`)) ng('_cms/gas/70_zukan.gs の ZUKAN_NOTE が src/lib/monster-zukan.js の NOTE と違う');

      const ids = JSON.parse(read('src/data/monster-ids.json'));
      const byId = new Map(db.monsters.map(entry => [entry.id, entry]));
      const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      const bad = [];
      let withSection = 0, withoutSection = 0;
      for (const monster of ids.monsters) {
        const file = monster.url.replace(/^\//, '');
        if (!exists(file)) continue;
        const html = read(file);
        // 基礎データ枠の中の h3（基礎データの無い体は単独の h2）。P-008-4
        const has = html.includes('<h3 class="basics-title">モンスター図鑑</h3>');
        if (has && !/<h2 class="section-title">(基礎データ|モンスター図鑑)<\/h2>(?:(?!<h2 )[\s\S])*<h3 class="basics-title">モンスター図鑑<\/h3>/.test(html)) {
          bad.push(`${file}: 図鑑の段が基礎データ枠の中に無い`);
        }
        const entry = byId.get(monster.id);
        if (!entry) {
          if (has) bad.push(`${file}: 図鑑データが無いのに節がある`);
          else withoutSection++;
          continue;
        }
        if (!has) { bad.push(`${file}: 図鑑データがあるのに節が無い`); continue; }
        withSection++;
        const quote = (html.match(/<blockquote>([\s\S]*?)<\/blockquote>/) || [])[1] || '';
        const quoted = quote.split(/<br>/).map(line => line.trim()).join('\n');
        if (quoted !== entry.text.split('\n').map(escape).join('\n')) bad.push(`${file}: 引用が図鑑の文章と一致しない`);
        if (!html.includes('出典：LINE：モンスターファーム ゲーム内『モンスター図鑑』より')) bad.push(`${file}: 出典が無い`);
        const hasRecord = html.includes('<h3 class="basics-title">運営者の育成記録</h3>');
        if (Boolean(entry.record) !== hasRecord) bad.push(`${file}: 育成記録の段の有無がデータと合わない`);
        if (entry.record && !html.includes(`${entry.capturedAt}時点`)) bad.push(`${file}: 育成記録に撮影日（${entry.capturedAt}時点）が無い`);
      }
      if (bad.length) ng(`モンスター図鑑の節の検査FAIL ${bad.length}件: ${bad.slice(0, 5).join(' / ')}`);
      else ok(`図鑑データのある ${withSection}体に節があり、無い ${withoutSection}体には無い（引用は全文一致・出典あり）`);
      if (!withSection) ng('図鑑の節があるページを1件も検査できていない');
    }
  }
}

// 売却時（プシュケー／プシュケーの粉末・build-spec 5-11）。JSONはCMSの monster_sale シートからGASが書き出す。
// JSONが規則（src/lib/monster-sale.js）どおりの形であること、基礎データのある体だけに「売却時」が出ること、
// 値がJSONと一致すること
head('29. 売却時（プシュケー／プシュケーの粉末）');
{
  const SALE_DB = 'src/data/monster-sale.json';
  if (!exists(SALE_DB)) {
    sk(`${SALE_DB} が無い（任意入力。無ければ項目を出さない）`);
  } else {
    let db = null;
    try { db = JSON.parse(read(SALE_DB)); } catch (error) { ng(`${SALE_DB} が読めない: ${error.message}`); }
    if (db) {
      try {
        const saleLib = require('../src/lib/monster-sale');
        const ids = JSON.parse(read('src/data/monster-ids.json'));
        const normalized = saleLib.normalizeDb(db, ids, SALE_DB);
        if (normalized.errors.length) ng(`売却時DBの規則の検査FAIL ${normalized.errors.length}件: ${normalized.errors.slice(0, 5).join(' / ')}`);
        else if (JSON.stringify(normalized.db) !== JSON.stringify(db)) ng(`${SALE_DB} の形が規則と違う（並び順・項目・note。CMSの公開で書き出したものか確かめる）`);
        else ok(`売却時DB ${db.monsters.length}体は規則どおり（ID順・1体1件・note もCMSの書き出しと同じ）`);
        if (!read('scripts/verify-cms-source.js').includes(`'${SALE_DB}'`)) ng(`${SALE_DB} がCMSモンスター公開の許可リストに無い`);
        const gasSale = exists('_cms/gas/71_sale.gs') ? read('_cms/gas/71_sale.gs') : '';
        if (!gasSale.includes(`var SALE_NOTE = '${saleLib.NOTE}';`)) ng('_cms/gas/71_sale.gs の SALE_NOTE が src/lib/monster-sale.js の NOTE と違う');

        // 基礎データのある体だけに出る。値はJSONと一致する
        const basicsIds = new Set(JSON.parse(read('src/data/monster-basics.json')).monsters.map(entry => entry.id));
        const byId = new Map(db.monsters.map(entry => [entry.id, entry]));
        const bad = [];
        let shown = 0;
        for (const monster of ids.monsters) {
          const file = monster.url.replace(/^\//, '');
          if (!exists(file)) continue;
          const html = read(file);
          const cell = html.match(/<span class="basics-cell-label">売却時<\/span><b class="basics-text">([^<]*)<\/b>/);
          const entry = byId.get(monster.id);
          const expected = entry && basicsIds.has(monster.id) ? saleLib.LABELS[entry.sale] : null;
          if (expected && !cell) bad.push(`${file}: 売却時があるのに項目が無い`);
          else if (expected && cell[1] !== expected) bad.push(`${file}: 売却時が「${cell[1]}」（データは「${expected}」）`);
          else if (!expected && cell) bad.push(`${file}: 基礎データか売却時のデータが無いのに項目がある`);
          if (expected && cell) shown++;
        }
        if (bad.length) ng(`売却時の項目の検査FAIL ${bad.length}件: ${bad.slice(0, 5).join(' / ')}`);
        else ok(`売却時の項目は ${shown}体に出ていて、基礎データの無い体・登録の無い体には出ていない`);
      } catch (error) { ng(`売却時DBの検査に失敗: ${error.message}`); }
    }
  }
}

// ---------------------------------------------------------------- 30
// カード詳細の節の順番・著者の行・能力が登場するモンスター解説（P-013-1・build-spec 12-3・12-6）。
// そのカードだけの文章（解説）を、ほかのカードと共通の部分が多い能力・アシスト効果より上に置く
head('30. カード詳細ページの h2 の順番・著者の行・能力が登場するモンスター解説');
{
  const MENTION_TITLE = 'このカードの能力が登場するモンスター解説';
  const ORDER = ['基本情報', 'ステータス', '管理者による評価', '管理者による解説', MENTION_TITLE,
    '能力', 'アシスト効果', 'おすすめ編成', '登場ガチャ', 'アシストカード一覧'];
  try {
    const { renderByline } = require('../src/lib/byline');
    const { MAX_MONSTERS, findCardMentions } = require('../src/lib/card-mentions');
    const cards = JSON.parse(read('src/data/assist-cards.json')).cards.filter(card => card.hidden !== true);
    const abilities = JSON.parse(read('src/data/assist-abilities.json')).abilities;
    const editorial = JSON.parse(read('src/data/monsters-editorial.json')).monsters;
    const publicMonsters = JSON.parse(read('src/data/monster-ids.json')).monsters
      .filter(monster => !(editorial[monster.id] && editorial[monster.id].hidden === true));
    const urlById = new Map(publicMonsters.map(monster => [monster.id, monster.url]));
    const mentions = findCardMentions(abilities, publicMonsters.map(monster => ({
      id: monster.id,
      explanation: (editorial[monster.id] || {}).explanation,
      releasedAt: (editorial[monster.id] || {}).releasedAt,
    })));
    const orderBad = [];
    const bylineBad = [];
    const mentionBad = [];
    let withByline = 0;
    let withMentions = 0;
    for (const card of cards) {
      const file = `cards/${card.cardId}.html`;
      if (!exists(file)) continue; // 有無は検査14が見る
      const html = read(file);
      const titles = [...html.matchAll(/<h2 class="section-title">([^<]*)<\/h2>/g)].map(match => match[1].trim());
      const ranks = titles.map(title => ORDER.indexOf(title));
      const sources = [...html.matchAll(/<article class="assist-ability-card[^>]*data-source="([^"]*)"/g)].map(match => match[1]);
      const firstOther = sources.findIndex(source => source !== 'イベント');
      if (ranks.some((rank, index) => rank < 0 || (index > 0 && rank <= ranks[index - 1]))
        || titles[0] !== '基本情報' || titles[titles.length - 1] !== 'アシストカード一覧'
        || titles.includes('管理者による解説') !== Boolean(card.explanation)
        || (firstOther >= 0 && sources.slice(firstOther).includes('イベント'))) {
        orderBad.push(`${file}（${titles.join(' → ')}）`);
      }

      const expectedByline = renderByline(card, '../');
      const actualByline = (html.match(/<p class="byline">.*<\/p>/) || [''])[0];
      if (actualByline !== expectedByline) bylineBad.push(file);
      if (expectedByline) withByline++;

      const expectedLinks = (mentions.get(card.cardId) || []).slice(0, MAX_MONSTERS).map(hit => `..${urlById.get(hit.id)}`);
      const section = (html.match(/<section class="section assist-mentions">[\s\S]*?<\/section>/) || [''])[0];
      const actualLinks = [...section.matchAll(/<a class="mon-card" href="([^"]*)"/g)].map(match => match[1]);
      if (Boolean(section) !== expectedLinks.length > 0 || actualLinks.join() !== expectedLinks.join()) mentionBad.push(file);
      if (section) withMentions++;
    }
    if (orderBad.length) ng(`カード詳細の h2 が決めた順番（${ORDER.join(' → ')}）になっていない ${orderBad.length}件: ${orderBad.slice(0, 3).join(' / ')}`);
    else ok(`カード詳細 ${cards.length}件の h2 が決めた順番どおり（能力はイベントが先）`);
    if (bylineBad.length) ng(`カード解説の著者の行がデータと違う ${bylineBad.length}件: ${bylineBad.slice(0, 5).join(', ')}`);
    else ok(`カード解説の著者の行はデータどおり（あり ${withByline}件・解説か著者が無いカードには出ていない）`);
    if (mentionBad.length) ng(`「${MENTION_TITLE}」がモンスター解説と違う ${mentionBad.length}件: ${mentionBad.slice(0, 5).join(', ')}`);
    else ok(`「${MENTION_TITLE}」は ${withMentions}件に出ていて、登場する体が無いカードには節が無い`);
  } catch (error) { ng(`カード詳細の節の検査に失敗: ${error.message}`); }
}

// ---------------------------------------------------------------- 結果
console.log('\n' + '-'.repeat(50));
console.log(`PASS ${pass} / FAIL ${fail} / WARN ${warn} / SKIP ${skip}`);
if (fail) {
  console.log('\n★ FAIL があります。コミットしないでください。');
  console.log('  意図した変更の場合は AGENTS.md を確認し、必要ならロックを更新してください。');
  process.exit(1);
}
console.log('OK');
