# iPhoneミラーリング撮影ツール

MacのiPhoneミラーリングに映したゲーム画面を、ショートカット1つで撮る。
**撮影モード**で保存先を作業ごとに分け、別の作業の画像が混ざらないようにする。

| 物 | 役割 |
|---|---|
| `shot.sh` | ミラーリング窓だけを、今のモードの保存先へ撮る。撮るたびに通知とログ |
| `lmf-mode.sh` | モードの確認・切り替え。Claude・LMFMode.app・手入力のどれもこれを通る |
| `mirror-winid.swift` | ミラーリング窓のウィンドウIDを出す |
| `launcher-main.swift` | LMFShot.app / LMFMode.app の本体（スクリプトを呼ぶだけ） |
| `install.sh` | 上を `~/Pictures/lmf-capture/` へ入れ、`~/Applications/LMFMode.app` を作る |
| `zukancap.py` | モンスター図鑑の自動撮影（右の矢印を押しては撮る）。下の「図鑑の自動撮影」 |
| `cardcap.py` | アシストカード詳細の自動撮影（ステータス・効果・能力・イベント）。下の「アシストカードの自動撮影」 |
| `cardcap_mock.py` | `cardcap.py --dry-run` が使う模擬のスマホ |

正はこのフォルダ。実行時はworktreeが消えても動くよう、`install.sh` がリポジトリの外へコピーする。
**ここを直したら `install.sh` を実行し直す。**

## 置き場所（リポジトリの外）

```text
~/Pictures/lmf-capture/
  bin/          lmf-mode・shot.sh・mirror-winid（install.sh が入れる）
  modes.conf    モード一覧（モード<TAB>表示名<TAB>保存先）。行を足せばモードが増える
  mode          今のモード（1行）
  mode.log      モードを変えた記録（日時・新・旧・誰が）
  shot.log      撮影の記録（日時・結果・モード・保存先）
  basics/       基礎データ（スキル monster-basics-capture が読む）
  skills/       技（スキル monster-skill-capture が読む。血統技図鑑の共通技）
  unique-skills/ 専用技（モンスター詳細の技タブ。1体ぶんずつ撮る）
  abilities/    アシスト能力（スキル assist-ability-capture が読む）
  effects/      アシスト効果（スキル assist-effect-capture が読む）
  zukan/        モンスター図鑑（スキル monster-zukan-capture が読む。zukancap.py の出力先も同じ）
  unsorted/     モードが未設定・不明のときの保存先
```

秘伝調査（`hiden`）の保存先は `~/claude/lmf-aisho/shots/`。調査側の自動撮影（`lmf-aisho/bin/snap.sh`）が
そのまま動くよう、従来の場所にしている。画像も観測データも公開リポジトリには入れない。

## モードの切り替え

どこから変えても、`mode.log` に誰が変えたかが残り、Macに通知が出る。

| どこから | 操作 |
|---|---|
| Claude | `~/Pictures/lmf-capture/bin/lmf-mode basics --by claude` |
| アプリ | **LMFMode.app** を開く → 一覧から選ぶ（今のモードが選ばれた状態で出る）。ショートカットを割り当てると速い |
| ターミナル | `~/Pictures/lmf-capture/bin/lmf-mode hiden` |

今のモードの確認は `lmf-mode`（引数なし）。保存先・枚数・最後に誰がいつ変えたかが出る。

## 取り違えを防ぐ仕組み

- **撮るたびに「基礎データ に保存（3枚目）」と通知が出る。**モードの切り忘れにその場で気づける
- **どこからモードを変えても通知が出る。**Claudeが変えたことも、アプリで変えたことも見える
- **モードが未設定・不明なら `unsorted/` へ撮る。**作業フォルダへ推測で入れない
- 知らないモード名への切り替えは拒否する（`modes.conf` に無い名前）
- 秘伝調査の自動撮影は「`shots/` に新しい画像が増えたか」で成功を判定するので、
  モードが `hiden` 以外だと「撮影失敗」と今のモードを出して止まる
- ミラーリング窓が見つからず画面全体を撮ったときは、通知と `shot.log`（`win=none`）に出る
- Claudeは作業が終わってもモードを勝手に戻さず、戻すか聞く（撮影の途中かもしれないため）

## 図鑑の自動撮影（zukancap.py）

ゲームの「モンスター図鑑」を1体目から順に撮る。撮る → **右の矢印だけ**を押す → 名前が変わったら撮る、を繰り返し、
1体目（撮影済みの名前）に戻る・`--stop-at` の名前に着く・押しても同じ名前のまま・`--max` に達する・図鑑の画面でなくなる、のどれかで止まる。
図鑑の画面かどうかは、押すたびに見出し「モンスター図鑑」の文字認識で確かめる。
（右の矢印の見た目を1体目と比べる検査は、翼などが矢印に重なると「画面が変わった」と誤って止まったので 2026-12-01 に外した。ボルシャックで発生）
読み取りはスキル `monster-zukan-capture`（図鑑の文章・絆レベル・育成回数・累計賞金額）。ここは撮るところまで。

押すのは右の矢印（ミラーリング画像の `ARROW_BOX` の中）だけ。3D・称号・通常・アクセサリ・戻る・下のメニューは押さない。
スマホの操作は技の自動撮影と同じく相性検証の道具（`~/claude/lmf-aisho/bin/ctl.sh`・常駐の `LMFCtl.app`）を借りる。
**`LMFCtl.app` は作り直さない。** 文字認識は `tools/skill-autocapture/jocr`（無ければ初回にビルドする）。

### 撮る前に（相性検証チームとスマホを取り合わない）

撮影は**相性検証チームがスマホを使っていない時間だけ**。必ず次の順で始める。

1. 相性検証の監督員（`~/claude/lmf-aisho/ops/` の体制。セッションは責任者に聞く）へ、図鑑を撮りたい時間と見込み
   （1体およそ5秒、所持数ぶん）を伝え、空いているか確かめる。夜の撮影の前後・night.sh が動いている間は頼まない
2. 監督員に `ops/phone-ok` を `stop` にしてもらう（`zukancap.py` は phone-ok が相性検証の撮影を許している間は動かない）
3. phone.lock を取る（`zukancap.py` は「図鑑」の文字が無いと動かない）

   ```bash
   printf '図鑑の自動撮影（責任者立ち会い）\t%s\n' "$(date '+%Y-%m-%d %H:%M')" > ~/claude/lmf-aisho/ops/phone.lock
   ```

4. 撮影モードを zukan にする：`~/Pictures/lmf-capture/bin/lmf-mode zukan --by claude`
5. ゲーム画面を「モンスター図鑑」の**1体目**にする（責任者がスマホかミラーリングで開く）

終わったら phone.lock を消し、監督員に終わったことと phone-ok を戻してよいことを伝える。

### 回す

```bash
# まず試しに3体（座標のずれを見る。初回は必ずこれから）
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --max 3
# 全体
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py
# 途中で止まったあと、続きの体を開いて回す（前の回の1体目に着いたら撮らずに止まる＝一周の重複を撮らない）
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --stop-at ミーア
```

`--stop-at` は空白・全角半角の括弧・＆の違いを無視して名前を比べる。名前の文字認識が崩れる体（例「カチョウフウゲツ」→「カチョウフウゲッ」）は
一致しないことがあるので、前の回の manifest の `name_ocr` をそのまま渡すか、何度か書いて候補を足す（`--stop-at A --stop-at B`）。
一致しなくても、その回の1体目に戻った時点では止まる。

出力は `~/Pictures/lmf-capture/zukan/<開始日時>-NNN.png` と `manifest-<開始日時>.tsv`（名前・文章・育成記録の文字認識。目安で、正は画像）。

**矢印の座標は、責任者のスマホのスクショ（1206×2622）を 2/3 倍してミラーリング画像へ当てはめた見積もり**（2026-11-30）。
初回の試し撮りで1枚目の画像を開き、右の矢印が `ARROW_BOX`（740,620〜815,720px）の中にあるか実測して、ずれていれば直す。

### ドライラン（スマホに触らない）

フォルダの画像を名前順に「押すたびに出る画面」とみなして、画面の判定・名前の読み取り・止まる条件だけを確かめる。何も保存しない。
スマホのスクショもミラーリング画像の座標へ縮めて読める。

```bash
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --dry-run <画像フォルダ>
```

2026-11-30、責任者のスクショ（スエコ→ミーア→スエコ）で「撮影済みのスエコに戻った」、（スエコ→ミーア）で「ミーアのまま」で止まることを確かめた。
2026-12-01、12/1 の撮影画像（クラスター→紅蓮弐式→ボルシャック→クレバス→ヴェルドラ）で、ボルシャックで止まらないこと・`--stop-at ヴェルドラ` で撮らずに止まることを確かめた。

## アシストカードの自動撮影（cardcap.py）

ゲームの「アシストカード一覧」から、対象のカードを開いて撮る。読み取りはスキル `assist-effect-capture`（ステータス・効果）と
`assist-ability-capture`（能力・イベント）。ここは撮るところまで。

1. レアリティとカードタイプで絞り込む
2. 一覧にはカード名が出ないので、サイトの画像（`assist-cards/`）と絵柄を照合する
   - 一致度 0.86 以上：そのカードとして開き、詳細のカード名でも確かめる
   - 0.56〜0.86：開いて、カード名で決める
   - 0.56 以下：開かず、manifest に「未登録・後で撮るかも」と残す
3. 撮って「とじる」。全部終わったら絞り込みを解除する

押してよい場所は `cardcap.py` の `ALLOW` だけ。**お気に入り（詳細の左上のハート）・戻る・下のメニューは押さない。**
押すたびに見出しの文字認識で画面を確かめ、想定外なら何も押さずに止まる。段の間隔が飛んでいるとき（枠の見落とし）も止まる。

- **ステータスは4凸・Lv上限のカードだけ撮る**（MRは60/60、SSRは50/50）。一覧から開いた詳細には「初期／最大」の切り替えが出ない。
  撮れなかったカードは、最後に名前と理由が出る（manifest の `skip` の行にも残る）
- 持っていないカードは一覧に出ない前提（所持カードの一覧のため）。ガチャの画面から手で開けば「最大」で撮れる

### 撮る前に（相性検証チームとスマホを取り合わない）

1. 責任者のOKをもらい、相性検証の監督員へ使う時間を伝える。01:30〜06:30 は使わない（`cardcap.py` も動かない）
2. `ops/phone-ok` が `stop` であることを確かめる（監督員だけが変える）
3. phone.lock を取る（「アシストカード」の文字が無いと動かない）。すでに鍵があるときは上書きせずに止まる

   ```bash
   ( set -C; printf 'アシストカードの自動撮影（責任者許可）\t%s\n' "$(date '+%Y-%m-%d %H:%M')" > ~/claude/lmf-aisho/ops/phone.lock )
   ```

4. ゲーム画面を「アシストカード一覧」にする

**終わったら（途中で止まったときも）phone.lock を消し、監督員に連絡する。**鍵がある間は相性検証の計算も待っている。

### 回す

```bash
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/cardcap.py --cards 白凰 --kinds status
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/cardcap.py --empty-stats --kinds status --max 5
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/cardcap.py --cards フレリア:SSR,サフィン --kinds abilities,events
```

| 引数 | 意味 |
|---|---|
| `--cards` | カード名（サイトのDBの表記）か cardId をカンマ区切り。レアリティ違いは `フレリア:SSR` |
| `--empty-stats` | サイトのDBでステータスが空のカード全部 |
| `--kinds` | `status`・`effects`・`abilities`・`events` をカンマ区切り（既定 `status`） |
| `--max` | この枚数を撮ったら止める |
| `--resume` | 前の回のフォルダ名。撮り終えたカードと種類を飛ばして、同じフォルダへ続きを撮る |

出力は `effects/auto/<開始日時>/`（ステータス・効果）と `abilities/auto/<開始日時>/`（能力・イベント）。

```text
<cardId>-status-01.png     カード詳細の上（ステータス）
<cardId>-effects-NN.png    アシスト効果（上から順。となりの画像と重なる）
<cardId>-abilities-00.png  能力タブの一覧。01 からが能力詳細（左上→右下の順）
<cardId>-events-00.png     イベントタブの一覧。01 からがイベント詳細
manifest.tsv               ファイル・cardId・カード名・レアリティ・種類・順番・文字認識・メモ
```

manifest の `kind` は、撮った種類のほかに `done`（その種類を撮り終えた。`order` は件数）と `skip`（撮れなかった・未登録）がある。
**イベント詳細の画面にはカード名が出ないので、どのカードかは manifest の cardId を正とする。**

### ドライラン（スマホに触らない）

画面調べ（2026-12-24）の画像を使う模擬のスマホを相手に、絞り込みから撮影、解除までを回す。知らない場所を押すと失敗する。
画像は撮ったMacにしか無い（公開リポジトリには入れない）。カードは白凰だけ。

```bash
~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/cardcap.py --cards 白凰 --kinds status,effects,abilities,events --dry-run
```

### 実機で確かめたこと（2026-12-24）

- 白凰は全種類、サフィン・シエナ・バン・フレリア（SSR）はステータス・能力・イベントを撮り、5枚とも画像を見て撮り漏れ・取り違えなし
- 時間は、白凰の全種類が6分6秒。能力20件とイベント2件のカードで約5分（Macの負荷が高い状態での値）
- フレリア（SSR）は能力タブに「能力がありません」と出る。この文が読めたときだけ0件として進む
- **師匠カード（フレリア SSR・MR、エイル、ルーカス）は、育成中のミッションでもらえる能力がカード詳細に出ない。**
  撮れた件数が少ない・0件でも、撮り漏れとも「能力が無い」とも決めない（読み方はスキル `assist-ability-capture`）
- 途中で止まって詳細が開いたままのときは、`--resume` で回すと閉じてから続ける（絞り込みも付け直す）
- **まだ確かめていないこと**：一覧を下へ送る動き（絞り込んだ結果が1画面に収まる組しか撮っていない）、イベント詳細を下へ送る動き

### サイトに未登録のカード（後で撮るかも）

2026-12-24 の一覧の先頭に、サイトのDBに無いMRが6枚あった（紫の羽の印で、オーラは黒・白・緑・黄・青・赤が1枚ずつ）。
絞り込みにはDBに無いタイプ「英雄」「天将」がある。どちらのタイプかは未確認。

## ショートカット

- **LMFShot（撮影）**：既存の `~/claude/lmf-aisho/LMFShot.app` と ⌃⇧⌘R をそのまま使う。
  中の `lmf-aisho/bin/shot.sh` がこのツールの `shot.sh` を呼ぶ（2026-10-05から）。
  画面収録の許可はこのアプリに付いているので、アプリを作り直すと許可を付け直す必要がある
- **LMFMode（モード切り替え）**：`~/Applications/LMFMode.app`。LMFShotと同じやり方でショートカット
  （例 ⌃⇧⌘M）を割り当てる。画面収録の許可は不要
- 新しいMacで使い始めるときは `install.sh --shot-app` で `~/Applications/LMFShot.app` も作る
