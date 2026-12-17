# ライ徹CMS 統合ソース

このディレクトリはGASプロジェクトへ反映する統合ソースの正です。P12-11段階2ではリポジトリ内だけに作成し、稼働中GASへは貼りません。

## ファイルと反映

manifest.jsonはリポジトリ側の正しい構成を列挙します。GASへ反映する段階では `.gs` と `.html` を同名で配置し、README.mdは運用文書としてリポジトリに残します。秘密値をソースへ書かず、Script Propertiesだけに置きます。

## Script Properties

ENVIRONMENTはproductionまたはrehearsal、SPREADSHEET_IDは対応bookを指定します。モンスター画像アップロードにはDRIVE_FOLDER_IDを使い、未設定の場合はsetup4_checkAllが`DRIVE_FOLDER_ID: ★未設定`を出します。productionだけGitHubの認証を設定します。GITHUB_APP_IDとGITHUB_APP_PRIVATE_KEYがあればGitHub Appの短命tokenを発行して使い、無ければGITHUB_TOKEN（PAT）を使います。アシスト画像・OCRにはASSIST_IMAGE_FOLDER_ID、GOOGLE_CLOUD_VISION_API_KEY、OCR_DAILY_LIMITを使います。破壊的setupはALLOW_DESTRUCTIVE_SETUPへ関数名と当日の日付を一度だけ設定します。

常設のtest環境は作りません。大改修のたびに本番bookのコピーを作り、ENVIRONMENT=rehearsalのプロジェクトでリハーサルしてから本番へ反映します。

## P12-19 新規カード登録の反映と確認

リポジトリ内の実装対象は `20_assist.gs`、`22_assist_status.gs`（能力の状態まとめ更新API・カード紐付け解除API）、`23_assist_hidden.gs`（カードの準備中）、`24_assist_author.gs`（解説の著者・日付）、`25_lmfdb_write.gs`（lMfDB追加・処置API）、`26_ability_capture.gs`（能力のスクショ取り込みAPI）、`27_assist_stats.gs`（ステータスの取り込みAPI・効果シートの組み立て）と `ui_assist.html`・`ui_ability_capture.html`・`ui_assist_stats.html` です。管理者がGASへ反映するときは、この2ファイルを同名ファイルへ同期して保存し、必要なリハーサルを終えてからdeploymentを更新します。CodexはApps Scriptエディタ、スプレッドシート、Drive、deploymentを操作しません。

反映後は次を手動確認します。

1. CMSを開き、bootstrap完了前は「＋ 新規カード」が無効、完了後は有効になる
2. ローカルプレビューではボタンが無効で、登録できない案内が表示される
3. 本番bookのコピーを使う場合は、`ENVIRONMENT=rehearsal`と`members!A1`の環境マーカーを確認する
4. 「＋ 新規カード」から未使用cardIdと必須属性を入力し、確認ダイアログにcardId、カード名、レアリティ、未公開の案内が出る
5. 登録後に一覧件数が1件増え、作成カードの既存編集画面が開き、画像追加の案内が出る
6. `cards`末尾に1行だけ追加され、`sourceOrder`が従来最大値+1、`version`が1、画像などの初期値が仕様どおりである
7. `assist_log`に`create-card / PASS / <cardId> sourceOrder=<値>`が1件ある
8. ページ再読み込み後も作成カードが一覧に現れ、cardIdが編集画面で変更不可である
9. 重複cardIdと同じカード名+レアリティが拒否される。確認用データを本番へ作る場合は、実運用で登録する1件だけを使い、試験専用行を追加しない

行追加後に「登録済みとして扱い、再実行しないでください」と表示された場合は、同じ入力を再送しません。`cards`のcardIdと`assist_log`を確認し、曖昧な条件で行を削除しません。新規カードは画像未登録のdraft相当であり、この操作だけでは公開、GitHub送信、静的ページ生成を行いません。

## セットアップ

setup1_createSheets、setup2_registerMe、対象を明示したsetup3_*、setup4_checkAllの順で実行します。全setupの戻り値1行目でENVIRONMENTとbook名を確認します。
破壊的setupが失敗した場合も一回限りの鍵は消費されるため、再実行前にALLOW_DESTRUCTIVE_SETUPを設定し直します。

## G3 ガチャCMSの反映

ガチャCMSはシート保存とバナー画像アップロードまでです。この段階ではGitHubへ送信せず、保存してもサイトは変わりません。Codexは次の操作を実行せず、管理者が行います。

1. Script Propertiesへ`GACHA_DRIVE_FOLDER_ID`を設定する
2. `50_gacha.gs`と`ui_gacha.html`をGASエディタへ追加し、`index.html`、`00_core.gs`、`40_setup.gs`を貼り替える
3. `setup1_createSheets`を実行し、`gachas`と`gacha_types`が新規作成されたことを確認する。新規作成だけなので`ALLOW_DESTRUCTIVE_SETUP`は不要
4. `gacha_types`シートの`label`列へ、神殿祭、スタフェス、超スタフェス、周年を手で入力する
5. `members`シートで自分の`scopes`へ`gacha`を追加する
6. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする

既存シートの削除、全消去、行削除は行いません。保存してもサイトは変わりません。

## G4 ガチャ公開経路の反映

G4のリポジトリ変更がmainへマージされた後、管理者が次の順で反映します。CodexはGAS、シート、Drive、GitHub Actionsを操作しません。

1. `_cms/gas/30_publish.gs`、`50_gacha.gs`、`ui_gacha.html`、`ui_publish.html`を同名のGASファイルへ同期して保存する
2. `setup1_createSheets`を再実行し、既存シートを保持したまま`gacha_publish_log`が追加されたことを確認する。新規シート追加だけなので`ALLOW_DESTRUCTIVE_SETUP`は不要
3. `gachas`シートの既存画像パスがある場合は`gacha-banner/`形式であることを確認する。G4導入前は画像・Drive利用がないため移行対象はない
4. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
5. ガチャ編集画面で対象を「公開対象にする」へ切り替えて保存する。これだけではサイトへ反映されない
6. 公開タブで「ガチャを公開」を押し、送信SHAを控える
7. 「ガチャ公開結果を確認」で成功を確認し、`gacha_publish_log`の送信済み・公開成功とGitHub Actionsの各検査を確認する
8. 公開ページ、トップ、リセマラ、該当カード・モンスター詳細の「登場ガチャ」をPC幅・スマートフォン幅で確認する

公開失敗時は再deploymentや連打をせず、画面のメッセージ、`gacha_publish_log`、失敗したGitHub Actions stepを共有します。`publishedAt`はGitHub送信前にシートへ確定するため、送信失敗後も残ります。次回公開でもその日付を変更しません。

## アシスト効果の一致時限定フラグ（conditional / conditionsJson）の反映

`assist_effects`シートへ`conditional`と`conditionsJson`の2列を追加します。管理者が次の順で行います。

1. `_cms/gas/20_assist.gs`、`40_setup.gs`、`ui_assist.html`を同名のGASファイルへ同期して保存する
2. `setup5_upgradeAssistEffectColumns`を実行し、`conditional / conditionsJson 列を追加しました`と表示されることを確認する。既存列・既存行は変更しないため`ALLOW_DESTRUCTIVE_SETUP`は不要
3. `setup4_checkAll`でアシスト側のissuesが0件であることを確認する
4. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする

この2列を追加するまで、アシスト画面は`assist_effects`の読み書きに失敗します。列追加とGAS同期は同じ作業でまとめて行います。既存行は空欄のままで`conditional=0`（限定なし）として扱われます。`conditionsJson`は`{"operator":"and"|"or","types":[...]}`だけを許可し、`types`は主血統一致・副血統一致・オーラ一致・モン類一致・種族一致の5種です。条件原文は保存しません。

## G6 モンスターの準備中（hidden列）の反映

`monsters`シートの末尾に`hidden`列を追加します。管理者が次の順で行います。

1. `10_monster.gs`、`40_setup.gs`、`50_gacha.gs`、`ui_monster.html`、`ui_gacha.html`を同名のGASファイルへ同期して保存する
2. `setup5_upgradeMonsterHiddenColumn`を実行し、`hidden 列を追加しました`と表示されることを確認する。既存列・既存行は変更しないため`ALLOW_DESTRUCTIVE_SETUP`は不要
3. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする

列を追加する前でも一覧の読み込みは動き、全件を公開扱いにします。新規登録と準備中の切り替えだけは、列が無いとsetupの実行を促して止まります。既存行は空欄のままで公開扱いです。準備中の体は公開時に`monsters-editorial.json`へ`"hidden": true`で出て、`build.js`が詳細ページ・一覧・sitemapから外します（`docs/gacha-design.md` 12章）。公開済み（`page-baseline.json`にある）体は準備中にできません。

## G6 アシストカードの準備中（hidden列）の反映

`cards`シートの末尾に`hidden`列を追加します。`23_assist_hidden.gs`は新しいファイルなので、GASエディタの「＋」→「スクリプト」で`23_assist_hidden`という名前のファイルを先に作ってから貼ります。

1. `23_assist_hidden`を新規作成して貼る。`20_assist.gs`、`40_setup.gs`、`10_monster.gs`、`ui_assist.html`も同名のGASファイルへ同期して保存する
2. `setup5_upgradeAssistCardHiddenColumn`を実行し、`hidden 列を追加しました`と表示されることを確認する。既存列・既存行は変更しないため`ALLOW_DESTRUCTIVE_SETUP`は不要
3. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする

既存行は空欄のままで公開扱いです。準備中のカードは公開時に`assist-cards.json`へ`"hidden": true`で出て、`build.js`が詳細ページ・一覧・sitemap・相性能力から外します（`docs/gacha-design.md` 12章）。準備中なら画像が未登録でも保存・公開できます。mainに`cards/<cardId>.html`があるカード（公開済み）は準備中にできません。列を追加するまで、準備中への切り替えはsetupの実行を促して止まり、外部能力DBの監査はcardsシートのヘッダー不一致で止まります。

## P12-16 効果OCRサニタイザの反映

対象は`ui_assist.html`の1ファイルだけです。シートの列追加もsetup関数の実行も不要です。

1. `_cms/gas/ui_assist.html`を同名のGASファイルへ同期して保存する
2. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
3. アシスト効果OCRで画像を1枚読み込み、候補の効果名・説明文が次のとおりになることを確認する
   - 括弧が全角`（）`になる
   - 英字の`II` / `III`が`Ⅱ` / `Ⅲ`になる
   - 読点の直後、全角括弧の直前に半角スペースが残らない
   - 効果名は`+`の直前が半角スペース1個、説明文は`+`の前後にスペースなし
   - 複数行の説明文で改行が保たれる

**この反映前でもアシスト公開は成功します。** 公開を止めていたのは`scripts/verify.js`側の
表記チェックで、そちらはmainへのマージだけで解消します。GAS反映は、以後のOCR取り込みで
表記を自動的に揃えるためのものです。未反映の間はOCR結果に半角括弧や英字ローマ数字が
残りますが、公開は失敗しません。

## 効果OCRタブ「候補JSONを貼り付け」（Claude読取）の反映

Vision OCRの精度が低いため、スクショの読み取りはClaude Codeのスキル `assist-effect-capture`
（`.claude/skills/assist-effect-capture/SKILL.md`）で行い、その出力JSONをCMSへ貼る導線です。
対象は`ui_assist.html`の1ファイルだけで、シートの列追加・setup関数・Script Propertiesの変更は不要です。
サーバー側（`20_assist.gs`）は変更せず、保存は従来の`api_asstSaveEffects`を通ります。

1. `_cms/gas/ui_assist.html`を同名のGASファイルへ同期して保存する
2. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
3. カードを開き「効果OCR」タブの先頭に「候補JSONを貼り付け（Claude読取）」があることを確認する
4. `node scripts/check-assist-effect-payload.js .claude/skills/assist-effect-capture/examples/c20k-MR-teosu.json --emit /tmp/teosu.json`
   の出力を、テオス（`c20k-MR-teosu`）以外のカードで貼ると「表示中のカードと違います」で拒否されることを確認する
5. テオスで貼ると候補12件になり、黄背景の候補に条件がチェック済み・判定根拠が「読取JSONで指定」になることを確認する
6. 以後は従来どおり「原画像確認」→「効果編集へ反映（未保存）」→「効果」タブで「効果を保存」

貼り付けたJSONはOCR候補と同じくブラウザ内だけに持ち、Driveやシートへは保存しません。
Vision OCRの導線はそのまま残しています。

## 能力取り込みタブ（Claude読取のアシスト能力）の反映

lMfDBを経由せず、スクショから能力を登録する導線です（`docs/ability-capture-design.md`）。
スキル `assist-ability-capture` が出したJSONを貼り、サーバーで判定し直してから保存します。
新規能力は`status: draft`で追加し、未紐付けの既存能力はこのカードへ`resolved`で紐付けます。
既存能力の本文・状態は変えません。シートの列追加・setup関数・Script Propertiesの変更は不要です。

`26_ability_capture.gs`と`ui_ability_capture.html`は新しいファイルです。GASエディタの「＋」から
同じ名前（`26_ability_capture`はスクリプト、`ui_ability_capture`はHTML）で先に作ってから貼ります。

1. `26_ability_capture.gs`・`ui_ability_capture.html`を新規作成して貼る。`20_assist.gs`・`ui_assist.html`・`index.html`も同名のGASファイルへ同期して保存する
2. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
3. カードを開き、タブの末尾に「能力取り込み」があることを確認する
4. `node scripts/check-assist-ability-payload.js .claude/skills/assist-ability-capture/examples/c0003-MR-hirameki.json --emit /tmp/alucard.json`
   の出力を、アルカード（`c0003-MR`）以外のカードで貼ると「表示中のカードと違います」で拒否されることを確認する
5. アルカードで貼り「判定を確認」を押すと、新規8件の判定が出て、シートが変わらないことを確認する
6. 「原画像と全件を照合した」にチェックを入れて保存すると、`abilities`末尾に8行（`status: draft`・`legacyId`空）が増え、
   `assist_log`に`apply-ability-capture / PASS`が1件あることを確認する
7. 能力タブで8件を確認済み（verified）にしてから、アシスト公開を実行する
8. 「外部能力DBを確認」の「その他」タブに「同じカードに同名あり」の分類が出ても、応答構造エラーにならないことを確認する

`20_assist.gs`の外部能力監査は`26_ability_capture.gs`の`asstCaptureAuditNameMatches_`を呼ぶため、
**`20_assist.gs`だけを先に反映しないでください**（監査が関数未定義で止まります）。

## GitHub App認証の反映

GitHub送信の認証は`30_publish.gs`だけにあります。ActionsとGASが同じGitHub Appを使い、PATの期限切れで公開が止まらないようにします。

1. `30_publish.gs`と`ui_publish.html`を最新版に置き換える
2. プロジェクトの設定 → スクリプト プロパティへ次を追加する（productionだけ）
   - `GITHUB_APP_ID`：GitHub AppのApp ID（数字。Client IDではない）
   - `GITHUB_APP_PRIVATE_KEY`：GitHubが発行した`.pem`の全文（`-----BEGIN RSA PRIVATE KEY-----`から`-----END RSA PRIVATE KEY-----`まで）。1行に潰れて貼られても復元し、PKCS#1はPKCS#8へ変換してから署名する（`Utilities.computeRsaSha256Signature`はPKCS#8しか受け付けず、PKCS#1のままだと`無効な引数: key`になる）
3. 新しいdeploymentを作る
4. 管理画面の公開タブで「GitHub接続を確認」を押し、`GitHub App で oginginlmftv2/line-monster-farm に接続できました（contents: write）。公開できます。`が出ることを確認する
   - `書き込み権限がありません`と出た場合は、AppのRepository permissionsでContentsをRead and writeにし、
     Installしたアカウント側で権限変更の承認（Review request）を済ませる。承認前は古い権限のまま
5. 確認できたら`GITHUB_TOKEN`をスクリプト プロパティから削除する（残っていても、App設定がある間は使われない）

Appは対象repositoryにInstallし、Repository permissionsはContents: Read and writeだけにします。発行したtokenは1時間有効で、GASのScript Cacheに50分だけ保持します。秘密鍵を作り直したら`GITHUB_APP_PRIVATE_KEY`を差し替えるだけで、次回から新しい鍵で発行します。

## token更新

GitHub Appを使う場合、定期的なtoken更新はありません。PAT（GITHUB_TOKEN）を使い続ける場合は、新tokenを最小権限で発行し、値を文書・ログ・チャットへ貼らずにスクリプト プロパティを更新します。rehearsalにはGitHub認証を設定しません。

## P-004 b モン類の文と掲載カード（mon_types）の反映

モン類ページの「運営者のひとこと」と「<モン類>のアシストカード」を、管理画面の「モン類」タブで編集できるようにします。
正はシート`mon_types`で、モンスター公開のときに`src/data/taxonomy.json`として書き出します（`docs/build-spec.md` 3-3）。
`monster`権限があるメンバーに「モン類」タブが出ます。新しいscopeは要りません。

**順番：リポジトリのPR（`verify-cms-source.js`が`taxonomy.json`を許可する変更を含む）を`main`へマージしてから**GASへ反映します。
先にGASだけ反映してモンスター公開すると、`main`側の検査が`taxonomy.json`を許可外として止めます。

`60_mon_type.gs`と`ui_mon_type.html`は新しいファイルです。GASエディタの「＋」から同じ名前
（`60_mon_type`はスクリプト、`ui_mon_type`はHTML）で先に作ってから貼ります。

1. `60_mon_type.gs`・`ui_mon_type.html`を新規作成して貼る。`00_core.gs`・`30_publish.gs`・`40_setup.gs`・`index.html`・`ui_publish.html`も同名のGASファイルへ同期して保存する（`ui_publish.html`は「公開結果を確認」系のボタンを別の折りたたみ枠に分けた変更）
2. `setup1_createSheets`を実行し、`作成: mon_types`と出ることを確認する。新規シート追加だけなので`ALLOW_DESTRUCTIVE_SETUP`は不要
3. `setup3_importMonTypesFromMain`を実行し、`mon_types に 6 行を取り込みました。`と出ることを確認する。
   `main`の`taxonomy.json`をそのまま取り込む。行が1つでもあれば何もしない（上書きしない）ので鍵は不要
4. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
5. 管理画面を開き直し、「モンスター」の隣に「モン類」タブが出て、6モン類の一覧（最終更新 2026-08-19・カード枚数）が出ることを確認する
6. 1件開いて何も変えずに「モンスターを公開」しても、`taxonomy.json`に差分が出ない（公開コミットに含まれても内容が同じ）ことを、
   公開結果の「公開成功」で確認する。取り込み→書き出しが同じバイト列になることは`scripts/test-mon-type-gas.js`が確かめている

シートを作る前・取り込む前にモンスター公開しても、`taxonomy.json`は公開コミットに含めず、`main`の内容がそのまま残ります。
`mon_types`の行は消さないでください（6行そろっていないとモンスター公開を止めます）。文を出したくないモン類は、本文と掲載カードを空にして保存します。
掲載カードに選べるのは公開中（準備中でない）のカードだけです。

## P-008-4 モンスター図鑑（monster_zukan）の反映

ゲーム内「モンスター図鑑」の文章を、管理画面で入力・公開できるようにします。育成記録（絆レベル・育成回数・累計賞金額）は2026-12-01から掲載しないので、シートの列も入力欄も持ちません。
正はシート`monster_zukan`（1体1行）で、モンスター公開のときに`src/data/monster-zukan.json`として書き出します（`docs/build-spec.md` 5-14）。
`monster`権限があるメンバーに「図鑑」タブ（候補JSONのまとめ貼り付け）が出て、モンスター編集画面に「モンスター図鑑」欄が出ます。新しいscopeは要りません。

**順番：リポジトリのPR（`verify-cms-source.js`が`monster-zukan.json`を許可する変更を含む）を`main`へマージしてから**GASへ反映します。
先にGASだけ反映してモンスター公開すると、`main`側の検査が`monster-zukan.json`を許可外として止めます。

`70_zukan.gs`と`ui_zukan.html`は新しいファイルです。GASエディタの「＋」から同じ名前
（`70_zukan`はスクリプト、`ui_zukan`はHTML）で先に作ってから貼ります。

1. `70_zukan.gs`・`ui_zukan.html`を新規作成して貼る。`00_core.gs`・`30_publish.gs`・`40_setup.gs`・`index.html`・`ui_monster.html`も同名のGASファイルへ同期して保存する
2. `setup1_createSheets`を実行し、`作成: monster_zukan`と出ることを確認する。新規シート追加だけなので`ALLOW_DESTRUCTIVE_SETUP`は不要
3. `setup3_importZukanFromMain`を実行し、`monster_zukan に 354 行を取り込みました。`（その時点のmainの体数）と出ることを確認する。
   `main`の`monster-zukan.json`をそのまま取り込む。行が1つでもあれば何もしない（上書きしない）ので鍵は不要
4. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
5. 管理画面を開き直し、「モン類」の隣に「図鑑」タブが出て「登録 354体」と出ること、モンスターを1体開くと「モンスター図鑑」欄に文章が出ることを確認する
6. 何も変えずに「モンスターを公開」して、`monster-zukan.json`に差分が出ない（公開コミットに含まれても内容が同じ）ことを確認する。
   取り込み→書き出しが同じバイト列になることは`scripts/test-zukan-gas.js`が確かめている

シートを作る前・取り込む前にモンスター公開しても、`monster-zukan.json`は公開コミットに含めず、`main`の内容がそのまま残ります。

入力の決まり（`src/lib/monster-zukan.js`と同じ。保存時にGASが止め、公開時に`verify.js`検査28がもう一度見る）：

- 入れられるのは`main`の`monster-ids.json`にある体と、monstersシートにある体（採番前・準備中も含む。IDは次の公開で`generate-ids.js`の採番と照合される）。名前はIDと一致しないと止まる
- 文章は改行をそのまま保つ。タブ・`<` `>`は入れられない。要約・言い換えをしない
- 育成記録（絆レベル・育成回数・累計賞金額）は受け付けない（貼り付けJSONに入っていれば止まる）
- 提供者が運営者以外のときは「本人が了解済み」の確認にチェックしないと保存できない（確認した日時を`providerConsentAt`に残す）
- 図鑑の欄は、変えたときだけ解説などの「保存する」でいっしょに保存される（入力に問題があれば、何も保存せずに止まる）。「図鑑を消す」で行を消すと、次の公開でページの節が無くなる

## 売却時（monster_sale）の反映

ハートを売却したときに得られるもの（プシュケー／プシュケーの粉末）を、モンスター編集画面の「売却時」欄から選んで保存できるようにします。
正はシート`monster_sale`（1体1行。分かっていない体は行を持たない）で、モンスター公開のときに`src/data/monster-sale.json`として書き出します（`docs/build-spec.md` 5-11）。
ページには基礎データのある体の「特徴」の最後にだけ出ます。新しいscopeやタブは要りません（`monster`権限）。

**順番：リポジトリのPR（`verify-cms-source.js`が`monster-sale.json`を許可する変更を含む）を`main`へマージしてから**GASへ反映します。
先にGASだけ反映してモンスター公開すると、`main`側の検査が`monster-sale.json`を許可外として止めます。

`71_sale.gs`は新しいファイルです。GASエディタの「＋」から同じ名前（スクリプト）で先に作ってから貼ります。

1. `71_sale.gs`を新規作成して貼る。`30_publish.gs`・`40_setup.gs`・`ui_monster.html`も同名のGASファイルへ同期して保存する
2. `setup1_createSheets`を実行し、`作成: monster_sale`と出ることを確認する。新規シート追加だけなので`ALLOW_DESTRUCTIVE_SETUP`は不要
3. `setup3_importSaleFromMain`を実行し、`monster_sale に 371 行を取り込みました。`（その時点のmainの体数）と出ることを確認する。
   `main`の`monster-sale.json`をそのまま取り込む。行が1つでもあれば何もしない（上書きしない）ので鍵は要らない
4. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
5. 管理画面でモンスターを1体開き、「売却時」欄に「未設定／プシュケー／プシュケーの粉末」の選択が出ることを確認する
6. 「属性」の画像の上にある「売却時」を選んで「保存する」（解説などといっしょに保存される）→ adminが「モンスターを公開」→「公開成功」。基礎データのある体のページの特徴に「売却時」が出る

シートが無い・空の間にモンスター公開しても、`monster-sale.json`は公開コミットに含めず、`main`の内容がそのまま残ります。
保存・削除・同時編集の規則は`scripts/test-sale-gas.js`が確かめます。

## P-009 公開の確認画面の反映

公開タブの3つのボタン（モンスター・アシスト・ガチャ）の確認を、`confirm()`からページの中の確認画面（「やめる」「公開する」）に変えます。
アプリ内ブラウザは`confirm()`を出せず、自動でキャンセルになるためです。サーバー側の処理と権限の条件は変わりません。

1. `ui_publish.html`を同名のGASファイルへ同期して保存する（貼るのはこの1つだけ）
2. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
3. 管理画面を開き直し、公開タブで「モンスターを公開」を押すと、下に「モンスターを公開しますか？」と「やめる」「公開する」が出ることを確認する
4. 「やめる」を押すと確認画面が閉じ、何も送られないことを確認する（アシスト・ガチャも同じ）。確認のために「公開する」は押さない

## P-013-1 アシストカードの解説の著者・日付の反映

アシストのカード編集画面に「解説の著者」「加筆した人」の欄を足し、カード詳細の解説に著者・加筆・公開日・更新日を出します。
`cards`シートの末尾に`author`・`contributors`・`createdAt`・`explanationUpdatedAt`の4列を追加します（既存の`updatedAt`列は行全体の保存日時なので別に持つ）。

**順番：リポジトリのPRを`main`へマージしてから**GASへ反映します。
**4列を足すsetupは、デプロイより前に実行します。**列が無いままデプロイすると、カードの保存がsetupの実行を促して止まり、外部能力DBの監査も`cards`シートのヘッダー不一致で止まります。

`24_assist_author.gs`は新しいファイルです。GASエディタの「＋」→「スクリプト」で`24_assist_author`という名前のファイルを先に作ってから貼ります。

1. `24_assist_author`を新規作成して貼る。`20_assist.gs`・`40_setup.gs`・`ui_assist.html`も同名のGASファイルへ同期して保存する
2. `setup5_upgradeAssistCardAuthorColumns`を実行し、`author / contributors / createdAt / explanationUpdatedAt 列を追加しました`と`著者「ぎん」を98枚に入れました（対象 98枚）`が出ることを確認する。既存の列は変更しないため`ALLOW_DESTRUCTIVE_SETUP`は不要
3. 「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする
4. 管理画面を開き直し、解説のあるカードを1枚開いて、「解説の著者」に「ぎん」が入っていることを確認する
5. adminが「アシストを公開」→「公開成功」。カード詳細の解説の下に「著者：ぎん」が出る

- 著者「ぎん」を入れるのは、2026-12-17の時点（commit `1cbe9cbf`）で解説があった98枚だけです。それより後に書かれた解説は`★著者が未設定の解説があります`と出るので、カード編集で入れます。再実行しても、著者が入っている行は変えません
- 公開日は記録が無いので空のままです。更新日は解説の本文を変えて保存したときだけ、公開日は解説を空から書いたときだけ、その日になります
- 著者名のリンク先は`members`シートの`profileUrl`です（モンスターの解説と同じ）
- 保存・日付・setupの規則は`scripts/test-assist-author-gas.js`が確かめます

## P-014 アシストカードのステータスの取り込みの反映

スクショから読んだステータス（応援効果・得意率・初期〇〇など3項目）を、効果と同じJSONで入れられるようにします。
ステータスだけのJSONは、アシストタブの上の「ステータスをまとめて取り込む」で複数のカードぶんをまとめて入れます。
シートの列追加・setup関数・Script Propertiesの変更は不要です。

`27_assist_stats.gs`と`ui_assist_stats.html`は新しいファイルです。GASエディタの「＋」から、
`27_assist_stats`（スクリプト）と`ui_assist_stats`（HTML）という名前のファイルを先に作ってから貼ります。

1. `27_assist_stats`・`ui_assist_stats`を新規作成して貼る。`20_assist.gs`・`ui_assist.html`・`index.html`も同名のGASファイルへ同期して保存する
2. **5つとも貼り終えてから**「デプロイ」→「デプロイを管理」→「編集」→「新しいバージョン」→「デプロイ」で再deploymentする。
   `20_assist.gs`の「効果を保存」は`27_assist_stats.gs`の関数を呼ぶので、`27_assist_stats`が無いまま反映すると効果が保存できない
3. 管理画面を開き直し、アシストタブの上に「ステータスをまとめて取り込む」が出ることを確認する
4. ジンゴロウ（`g3-MR-jingorou`）のステータスだけのJSONを貼って「確かめる」を押し、「新規 1枚」と 応援効果 +30%／得意率 +40%／初期ジャッジ +30 が出ることを確認する。ここまでは何も保存されない
5. 「スクショと全部見比べた」にチェック →「1枚のステータスを保存」。カードを開いて「ステータス（3項目）」に入っていることを確認する
6. adminが「アシストを公開」→「公開成功」。カード詳細に「ステータス」の表が出る

- 変わるのは`cards`シートの`statsJson`と、保存の記録（`version`・`updatedAt`・`updatedBy`）だけです。1枚でも検査に落ちれば何も書かず、途中で失敗したら元に戻します
- 登録済みの値と違うときは、今の値と新しい値を並べて出し、確認のチェック（効果OCRタブでは選択）が無ければ上書きしません
- 効果OCRタブの「効果編集へ反映」は、未保存の反映なので確認ダイアログを出さなくしました（アプリ内ブラウザは`confirm()`を出せないため）。照合のチェックは今までどおり要ります
- 検査・保存・画面の規則は`scripts/test-assist-stats-gas.js`が確かめます
