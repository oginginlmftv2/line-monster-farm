#!/usr/bin/env python3
"""モンスター図鑑を、iPhoneミラーリング経由で1体ずつ自動撮影する（P-008-2）。

使い方（ゲーム画面は「モンスター図鑑」の1体目を開いておく。README の「図鑑の自動撮影」の手順を先に）:
  ~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py
  ~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --max 5      # 5体で止める（試し撮り）
  ~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --stop-at ミーア  # ミーアに着いたら撮らずに止める（続きから撮るとき）
  ~/claude/lmf-aisho/analysis/.venv/bin/python -u tools/mirror-capture/zukancap.py --dry-run <画像フォルダ>

撮る → 右の矢印を押す → 名前が変わるのを待って撮る … を繰り返す。
止まるのは次のどれか：1体目（撮影済みの名前）に戻った／--stop-at の名前に着いた／押しても同じ名前のまま／--max に達した／
画面がモンスター図鑑でない。
出力は ~/Pictures/lmf-capture/zukan/（zukan モードの保存先＝スキル monster-zukan-capture の取り込みフォルダ）へ
<開始日時>-NNN.png と manifest-<開始日時>.tsv。manifest の名前は文字認識の目安で、正は画像。

押すのは右の矢印だけ（ARROW_BOX の外は押さない）。3D・称号・通常・アクセサリ・戻る・下のメニューは押さない。
スマホは相性検証チームと共有。ops/phone.lock が「図鑑」で取られていて、phone-ok が相性検証の撮影を許していないときだけ動く。

--dry-run <フォルダ>：スマホに触らず、フォルダの画像を名前順に「押すたびに出る画面」とみなして、
画面の判定・名前の読み取り・止まる条件を確かめる。何も保存しない。スマホのスクショ（1206px幅など）は
ミラーリング画像の座標へ縮めて読む。
"""
import os, sys, time, subprocess, datetime, argparse

AISHO = os.path.expanduser('~/claude/lmf-aisho')
CTL = os.path.join(AISHO, 'bin/ctl.sh')
LOCK = os.path.join(AISHO, 'ops/phone.lock')
PHONE_OK = os.path.join(AISHO, 'bin/phone_ok.py')
HERE = os.path.dirname(os.path.abspath(__file__))
JOCR = os.path.join(HERE, '..', 'skill-autocapture', 'jocr')
OUT = os.path.expanduser('~/Pictures/lmf-capture/zukan')

from PIL import Image

# ---- 座標（ミラーリング画像 828x1836 のpx。ctl.sh へは半分の pt で渡す）----
# ゲーム画面は外枠の内側 x=12〜816・y=72〜1820 に 2/3 倍で映る（2026-10-05 basics の実測）。
# 下の値は責任者のスクショ（1206x2622）の位置を 2/3 倍して足したもの。**初回の撮影で1枚撮って実測し、ずれていれば直す**
W, H = 828, 1836
SCREEN = (12, 72, 2 / 3)          # 左上 x, y と倍率
ARROW = (773, 667)                # 右の矢印の中心
ARROW_BOX = (740, 620, 815, 720)  # 押してよい範囲（右の矢印だけ）
NAME_BOX = (150, 1125, 680, 1180)    # 名前の帯（文字認識で名前を拾う範囲）
TEXT_BOX = (60, 1220, 770, 1360)     # 図鑑の文章（上の「血統・モン類」の行は含めない）
RECORD_BOX = (60, 1385, 800, 1500)   # 絆レベル・育成回数・累計賞金額
TITLE_WORD = 'モンスター図鑑'


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def ctl(*args):
    subprocess.run([CTL, *map(str, args)], check=True)


def tap_arrow():
    x, y = ARROW
    assert ARROW_BOX[0] <= x <= ARROW_BOX[2] and ARROW_BOX[1] <= y <= ARROW_BOX[3], '右の矢印の外は押さない'
    ctl('tap', round(x / 2), round(y / 2))


def to_mirror(im):
    """スマホのスクショ（dry-run 用）をミラーリング画像の座標へ縮めて黒い外枠に置く"""
    im = im.convert('RGB')
    if im.size == (W, H):
        return im
    x0, y0, k = SCREEN
    k = (W - 2 * x0) / im.size[0]
    small = im.resize((round(im.size[0] * k), round(im.size[1] * k)))
    canvas = Image.new('RGB', (W, H), (0, 0, 0))
    canvas.paste(small, (x0, y0))
    return canvas


_ocrp = None


def ocr(path):
    """常駐させた jocr（tools/skill-autocapture/jocr）に読ませる。返り値は (文字, x, y) のリスト"""
    global _ocrp
    if _ocrp is None or _ocrp.poll() is not None:
        _ocrp = subprocess.Popen([JOCR], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
    _ocrp.stdin.write(path + '\n'); _ocrp.stdin.flush()
    res = []
    while True:
        l = _ocrp.stdout.readline()
        if not l or l.strip() == 'END':
            break
        p = l.rstrip('\n').split('\t')
        if len(p) == 3:
            res.append((p[0], int(p[1]), int(p[2])))
    return res


def inside(box, x, y):
    return box[0] <= x <= box[2] and box[1] <= y <= box[3]


def read_screen(path):
    """(図鑑の画面か, 名前, 文章, 育成記録) を返す。どれも目安（正は画像）"""
    t = ocr(path)
    is_zukan = any(TITLE_WORD in s for s, x, y in t if y < 400)
    name = ''.join(s.strip() for s, x, y in sorted(t, key=lambda v: v[1]) if inside(NAME_BOX, x, y))
    text = '/'.join(s.strip() for s, x, y in sorted(t, key=lambda v: (v[2], v[1])) if inside(TEXT_BOX, x, y))
    record = ' '.join(s.strip() for s, x, y in sorted(t, key=lambda v: (v[2] // 30, v[1])) if inside(RECORD_BOX, x, y))
    return is_zukan, name, text, record


def norm_name(s):
    """名前の照合用。空白・括弧の全角半角・＆の違いを無視する（文字認識で「麻倉 葉」「巨人（エレン）」のように揺れる）"""
    s = ''.join(str(s).split())
    return s.translate(str.maketrans('（）＆・', '()&･'))


def ensure_jocr():
    if not os.path.exists(JOCR):
        log('jocr をビルドします')
        subprocess.run(['swiftc', '-O', JOCR + '.swift', '-o', JOCR], check=True)


def check_phone():
    """相性検証の撮影とぶつからないか。だめなら理由を出して止まる"""
    lock = open(LOCK, encoding='utf-8').read() if os.path.exists(LOCK) else ''
    if '図鑑' not in lock:
        sys.exit('ops/phone.lock が「図鑑」で取られていない。README の「図鑑の自動撮影」の手順で、相性検証の監督員に空き時間を確かめてから作る')
    if os.path.exists(PHONE_OK) and subprocess.run([sys.executable, PHONE_OK], capture_output=True).returncode == 0:
        sys.exit('phone-ok が相性検証の撮影を許している時間。相性検証の監督員に stop にしてもらってから回す')
    if subprocess.run(['pgrep', '-f', 'night.sh'], capture_output=True).returncode == 0:
        sys.exit('night.sh（相性検証の夜の撮影）が動いている')


class Phone:
    """本番：ctl.sh で撮って押す"""

    def __init__(self, tmp):
        self.tmp, self.n = tmp, 0

    def shot(self):
        self.n += 1
        p = os.path.join(self.tmp, f'cur{self.n % 3}.png')
        if os.path.exists(p):
            os.remove(p)
        ctl('shot', p)
        return p, Image.open(p).convert('RGB')

    def next(self):
        tap_arrow()


class DryRun:
    """ドライラン：フォルダの画像を、押すたびに次の1枚が出るとみなす。最後の1枚のあとは同じ画面が続く"""

    def __init__(self, folder, tmp):
        self.files = sorted(os.path.join(folder, f) for f in os.listdir(folder) if f.lower().endswith('.png'))
        if not self.files:
            sys.exit(f'{folder} に PNG が無い')
        self.i, self.tmp, self.n = 0, tmp, 0

    def shot(self):
        self.n += 1
        im = to_mirror(Image.open(self.files[self.i]))
        p = os.path.join(self.tmp, f'cur{self.n % 3}.png')
        im.save(p)
        return p, im

    def next(self):
        x, y = ARROW
        assert inside(ARROW_BOX, x, y)
        log(f'  （ドライラン）右の矢印を押す: ({x}, {y})px = ({round(x / 2)}, {round(y / 2)})pt')
        self.i = min(self.i + 1, len(self.files) - 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', metavar='フォルダ')
    ap.add_argument('--max', type=int, default=500, help='この体数で止める（既定 500）')
    ap.add_argument('--wait', type=float, default=1.0, help='押してから撮るまでの秒（既定 1.0）')
    ap.add_argument('--stop-at', metavar='名前', action='append', default=[],
                    help='この名前に着いたら撮らずに止める（続きから撮り直すとき、前の回の1体目を渡す。何度でも書ける）')
    a = ap.parse_args()
    dry = a.dry_run is not None
    ensure_jocr()
    if dry:
        tmp = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'zukancap-dry')
        os.makedirs(tmp, exist_ok=True)
        dev, wait = DryRun(a.dry_run, tmp), 0
    else:
        check_phone()
        tmp = os.path.join(OUT, '_tmp')
        os.makedirs(tmp, exist_ok=True)
        dev, wait = Phone(tmp), a.wait
    stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M')
    t0 = time.time()

    p, im = dev.shot()
    ok, name, text, record = read_screen(p)
    if not ok or not name:
        sys.exit(f'モンスター図鑑の画面から始めてください（見出し {"あり" if ok else "なし"}・名前「{name}」）: {p}')
    stops = {norm_name(x) for x in a.stop_at}
    if norm_name(name) in stops:
        sys.exit(f'1体目が --stop-at の「{name}」。続きの1体目を開いてから回す')
    rows, seen, end = [], {}, ''
    while True:
        n = len(rows) + 1
        f = os.path.join(OUT, f'{stamp}-{n:03d}.png')
        if not dry:
            im.save(f)
        rows.append((n, os.path.basename(f), name, text, record))
        seen[name] = n
        log(f'{n:3d} {name}　{text[:30]}　{record}')
        if n >= a.max:
            end = f'--max {a.max} に達した'
            break
        # 画面がモンスター図鑑のままかは、押したあとの見出しの文字認識（TITLE_WORD）で確かめる。
        # 右の矢印の見た目を1体目と比べる検査は、翼などが矢印に重なると「画面が変わった」と誤って止まる
        # （2026-12-01 ボルシャック）ので使わない。最後の体で矢印が無ければ「押しても同じ名前のまま」で止まる
        dev.next()
        new = None
        for _ in range(5):
            time.sleep(wait or 0)
            p, im = dev.shot()
            ok, name2, text2, record2 = read_screen(p)
            if not ok:
                end = f'モンスター図鑑の画面でなくなった: {p}'
                break
            if name2 and (name2, text2) != (name, text):
                new = (name2, text2, record2)
                break
            time.sleep(0.5 if not dry else 0)
        if end:
            break
        if new is None:
            end = f'押しても「{name}」のまま（最後の体）'
            break
        name, text, record = new
        if norm_name(name) in stops:
            end = f'--stop-at の「{name}」に着いた（撮らずに止めた）'
            break
        if name in seen:
            end = f'撮影済みの「{name}」（{seen[name]}体目）に戻った'
            break
    sec = round(time.time() - t0)
    lines = [f'# zukancap\tstart={stamp}\tcaptured={len(rows)}\tsec={sec}\tend={end}' + ('\tdry-run' if dry else ''),
             'n\tfile\tname_ocr\ttext_ocr\trecord_ocr'] + ['\t'.join(map(str, r)) for r in rows]
    if dry:
        print('\n'.join(lines))
    else:
        with open(os.path.join(OUT, f'manifest-{stamp}.tsv'), 'w', encoding='utf-8') as fp:
            fp.write('\n'.join(lines) + '\n')
    log(f'終了 {len(rows)}体 {sec}秒 理由：{end}' + ('（ドライラン。何も保存していない）' if dry else f' → {OUT}'))


if __name__ == '__main__':
    main()
