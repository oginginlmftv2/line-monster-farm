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

## ショートカット

- **LMFShot（撮影）**：既存の `~/claude/lmf-aisho/LMFShot.app` と ⌃⇧⌘R をそのまま使う。
  中の `lmf-aisho/bin/shot.sh` がこのツールの `shot.sh` を呼ぶ（2026-10-05から）。
  画面収録の許可はこのアプリに付いているので、アプリを作り直すと許可を付け直す必要がある
- **LMFMode（モード切り替え）**：`~/Applications/LMFMode.app`。LMFShotと同じやり方でショートカット
  （例 ⌃⇧⌘M）を割り当てる。画面収録の許可は不要
- 新しいMacで使い始めるときは `install.sh --shot-app` で `~/Applications/LMFShot.app` も作る
