#!/usr/bin/env python3
"""アシストカード詳細を、iPhoneミラーリング経由で自動撮影する（P-016）。

使い方（ゲーム画面は「アシストカード一覧」を開いておく。README の「アシストカードの自動撮影」の手順を先に）:
  PY=~/claude/lmf-aisho/analysis/.venv/bin/python
  $PY -u tools/mirror-capture/cardcap.py --cards 白凰 --kinds status
  $PY -u tools/mirror-capture/cardcap.py --empty-stats --kinds status            # ステータスが空のカード全部
  $PY -u tools/mirror-capture/cardcap.py --cards フレリア:SSR,c9-SSR-safin --kinds abilities,events
  $PY -u tools/mirror-capture/cardcap.py --empty-stats --kinds status --resume 20261224-140000
  $PY -u tools/mirror-capture/cardcap.py --cards 白凰 --kinds status,effects,abilities,events --dry-run

撮る種類（--kinds）
  status     ステータス（4凸・Lv上限のカードだけ）
  effects    アシスト効果を最下部まで
  abilities  能力タブの能力を1件ずつ
  events     イベントタブの、虫めがねが付いた行を1件ずつ

流れ：レアリティとカードタイプで絞る → 絵柄をサイトの画像（assist-cards/）と照合して開く → 詳細のカード名を確かめて撮る → とじる。
絵柄の一致が微妙なカードは、開いてカード名で決める。サイトに無さそうな絵柄は開かず「未登録・後で撮るかも」と記録する。

押すのは ALLOW に書いた場所だけ。お気に入り（左上のハート）・戻る・下のメニューは範囲に入れていない。
押す前の画面を見出しの文字認識で確かめ、想定外なら何も押さずに止まる（止まるまでに撮ったものは残る）。
スマホは相性検証チームと共有。ops/phone.lock が「アシストカード」で取られているときだけ動く。

--dry-run はスマホに触らない。画面調べ（2026-12-24）の画像を使う模擬のスマホを相手に、同じ手順を最後まで回す。
"""
import argparse
import datetime
import difflib
import json
import os
import re
import subprocess
import sys
import time
import unicodedata

import numpy as np

AISHO = os.path.expanduser('~/claude/lmf-aisho')
CTL = os.path.join(AISHO, 'bin/ctl.sh')
LOCK = os.path.join(AISHO, 'ops/phone.lock')
PHONE_OK = os.path.join(AISHO, 'bin/phone_ok.py')
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
JOCR = os.path.join(REPO, 'tools/skill-autocapture/jocr')
ROOT = os.path.expanduser('~/Pictures/lmf-capture')
sys.path.insert(0, os.path.join(AISHO, 'bin'))
try:
    import safeimg  # noqa: F401  書き込み途中の画像を開かない
except ImportError:
    pass
from PIL import Image

KINDS = ['status', 'effects', 'abilities', 'events']
KIND_DIR = {'status': 'effects', 'effects': 'effects', 'abilities': 'abilities', 'events': 'abilities'}

# ---- 座標（ミラーリング画像 828x1836 のpx。ctl.sh へは半分の pt で渡す）。2026-12-24 に実測 ----
# 役割: (押してよい画面, (x0, y0, x1, y1))。ここに無い場所は押せない
ALLOW = {
    '絞り込みを開く': ('list', (565, 1380, 700, 1418)),
    'カード': ('list', (30, 330, 775, 1340)),
    'しぼりこみタブ': ('filter', (460, 400, 740, 445)),
    '条件': ('filter', (65, 485, 740, 1425)),
    'リセット': ('filter', (560, 1450, 745, 1485)),
    'OK': ('filter', (465, 1550, 660, 1600)),
    'タブ': ('detail', (50, 755, 780, 797)),
    '能力の枠': ('detail', (45, 850, 760, 1510)),
    '虫めがね': ('detail', (712, 850, 752, 1510)),
    '詳細をとじる': ('detail', (315, 1550, 515, 1605)),
    '能力詳細をとじる': ('ability', (315, 1172, 515, 1228)),
    'イベント詳細をとじる': ('event', (315, 1550, 515, 1605)),
}
TABS = {'effects': (150, 776), 'abilities': (413, 776), 'events': (677, 776)}
# 送れる枠: (画面, 掴む x, 見える範囲 y0, y1, スクロールバーの x, バーの下端 y)
PANES = {
    'list': ('list', 172, 306, 1440, 797, 1424),
    'filter': ('filter', 282, 480, 1500, 778, 1490),
    'detail': ('detail', 402, 832, 1524, 790, 1502),
    'event': ('event', 402, 400, 1410, 778, 1400),
}
COL_X = [25, 179, 333, 487, 640]
CARD_W, CARD_H, CARD_PITCH = 141, 193, 208.4
HI, LO = 0.86, 0.56     # 絵柄の一致。HI以上＝そのカード／LO以下＝未登録／間は開いて名前で決める（実測 0.86以上・0.56以下）
COIN_X = [611, 661, 712, 763]
MAX_LV = {'MR': 60, 'SSR': 50}
CREAM = np.array([255, 251, 222])
SOIL = np.array([98, 80, 50])   # 一覧の地の色


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


class Stop(Exception):
    """想定外の画面。何も押さずに止まる"""


class Skip(Exception):
    """このカードは撮らない（理由つき）"""


# ---------- 文字認識 ----------

_ocrp = None


def ocr(path):
    global _ocrp
    if _ocrp is None or _ocrp.poll() is not None:
        _ocrp = subprocess.Popen([JOCR], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
    _ocrp.stdin.write(path + '\n')
    _ocrp.stdin.flush()
    res = []
    while True:
        line = _ocrp.stdout.readline()
        if not line:
            raise Stop(f'文字認識が途中で終わった: {path}')
        if line.strip() == 'END':
            return res
        p = line.rstrip('\n').split('\t')
        if len(p) == 3:
            res.append((p[0].strip(), int(p[1]), int(p[2])))


def plain(s):
    """濁点・半濁点を外す。文字認識が「しぼりこみ」を「しほりこみ」と読むことがある（2026-12-24 実測）"""
    return ''.join(c for c in unicodedata.normalize('NFD', s) if c not in '\u3099\u309a')


def screen_of(t):
    def has(word, y0, y1):
        return any(plain(word) in plain(s) and y0 <= y <= y1 for s, x, y in t)
    if has('能力詳細', 690, 745):
        return 'ability'
    if has('イベント詳細', 315, 365):
        return 'event'
    if has('カード詳細', 315, 365):
        return 'detail'
    if has('しぼりこみ設定', 315, 365):
        return 'filter'
    # 詳細などの後ろに透けて見える見出しと取り違えないよう、所持数も読めたときだけ一覧とみなす
    if has('カード一覧', 255, 295) and has('所持数', 1545, 1595):
        return 'list'
    return '?'


# ---------- 画像から枠を読む ----------

def arr(im):
    return np.asarray(im.convert('RGB')).astype(int)


def runs(on, y0):
    r, s = [], None
    for i, v in enumerate(list(on) + [False]):
        if v and s is None:
            s = i
        if not v and s is not None:
            r.append((y0 + s, y0 + i))
            s = None
    return r


def card_rows(a):
    """上下とも全部見えているカードの段の、上端 y"""
    d = np.abs(a[306:1440, 35:155] - SOIL).sum(2)
    return [y1 - 194 for y0, y1 in runs((d > 60).mean(1) > .15, 306) if 190 <= y1 - y0 <= 200 and y1 <= 1355]


def has_card(a, x, y):
    return (np.abs(a[y + 20:y + 170, x + 10:x + 130] - SOIL).sum(2) > 60).mean() > .3


def boxes(a, x0, x1, height):
    """詳細の下半分に並ぶ枠（能力・イベントの行）のうち、上下とも見えているものの (上端, 下端)"""
    d = np.abs(a[832:1524, x0:x1] - CREAM).sum(2)
    return [(p, q) for p, q in runs((d > 14).mean(1) > .5, 832) if abs(q - p - height) <= 5]


def last_edge(a):
    """詳細の下半分で、いちばん下に何か描いてある y（枠の見落としの検査用）"""
    d = np.abs(a[832:1518, 45:385] - CREAM).sum(2)
    return 832 + int(np.nonzero((d > 14).mean(1) > .5)[0].max(initial=0))


def coins(a, xs, y, r=4):
    """青く点いた上限解放のコインの数"""
    n = 0
    for x in xs:
        c = a[y - r:y + r, x - 3:x + 3].mean((0, 1))
        n += bool(c[2] > c[0] + 40)
    return n


def lit(a, x, y, half=85):
    """ボタンが点灯（オレンジ）しているか"""
    p = a[y - 20:y - 14, x - half:x + half].mean((0, 1))
    return bool(p[0] - p[2] > 110)


def is_lens(a, y):
    return bool(a[y - 20:y + 20, 712:752].std((0, 1)).min() > 35)


def at_bottom(a, pane):
    x, end = PANES[pane][4:]
    return bool(a[end - 4:end, x].sum(1).mean() > 560)


def shift_of(a, b, pane):
    """送ったあと中身が何px上へ動いたか。分からなければ None"""
    y0, y1 = PANES[pane][2:4]
    x0, x1 = (30, 540) if pane == 'list' else (40, 760)
    p, q = a[y0 + 8:y1 - 8, x0:x1:3], b[y0 + 8:y1 - 8, x0:x1:3]
    h, best = len(p), None
    for s in range(0, h - 110):
        e = np.abs(p[s:] - q[:h - s]).mean()
        if best is None or e < best[0]:
            best = (e, s)
    return best[1] if best[0] < 12 else None


# ---------- カードの照合 ----------

def feat(im):
    g = np.asarray(im.convert('RGB').resize((28, 30), Image.BILINEAR)).astype(float)
    g -= g.mean((0, 1))
    return g / np.sqrt((g ** 2).sum() + 1e-9)


class Matcher:
    """サイトの画像と絵柄を比べる。左上の印・右上のレアリティ・下のLvの帯は使わない"""

    def __init__(self, cards):
        self.refs = []
        for c in cards:
            p = os.path.join(REPO, 'assist-cards', os.path.basename(c.get('image') or ''))
            if not os.path.isfile(p):
                log(f'サイトの画像が無いので絵柄では探せない: {c["name"]}（{c["cardId"]}）')
                continue
            im = Image.open(p).convert('RGB')
            w, h = im.size
            fs = []
            for z in (1, .93, .86):
                for dx in (0, .5, 1):
                    for dy in (0, .5, 1):
                        W, H = w * z, h * z
                        x, y = (w - W) * dx, (h - H) * dy
                        fs.append(feat(im.crop((int(x + W * .18), int(y + H * .2), int(x + W * .95), int(y + H * .83)))))
            self.refs.append((c, np.stack(fs)))

    def best(self, im, x, y):
        f = feat(im.crop((x + 25, y + 39, x + 134, y + 160)))
        return max(((float((F * f).sum((1, 2, 3)).max()), c) for c, F in self.refs), key=lambda v: v[0])


def norm(s):
    return re.sub(r'[\s・･◎●○◉®［］\[\]()（）]', '', s)


def name_score(seen, name):
    """文字認識の名前とDBの名前の近さ。DBの名前の「(ライバル)」「・リゾート」は画面に出ないことがある"""
    s = norm(seen)
    base = re.sub(r'[（(].*?[)）]', '', name)
    return max(difflib.SequenceMatcher(None, s, norm(n)).ratio() for n in {name, base, base.split('・')[0]})


def detail_name(t):
    return ''.join(s for s, x, y in sorted(t, key=lambda v: v[1]) if 425 <= y <= 460 and 300 <= x <= 585)


def level_of(t):
    s = ''.join(s for s, x, y in sorted(t, key=lambda v: v[1]) if 545 <= y <= 578 and 300 <= x <= 470)
    m = re.search(r'(\d{1,2})\s*/\s*(\d{2})', s)
    return (int(m[1]), int(m[2])) if m else None


# ---------- スマホ ----------

class Phone:
    wait = 1.2

    def __init__(self, tmp):
        self.tmp, self.n = tmp, 0

    def shot(self):
        self.n += 1
        p = os.path.join(self.tmp, f'cur{self.n % 3}.png')
        if os.path.exists(p):
            os.remove(p)
        subprocess.run([CTL, 'shot', p], check=True)
        return p, Image.open(p).convert('RGB')

    def tap(self, x, y):
        subprocess.run([CTL, 'tap', str(round(x / 2)), str(round(y / 2))], check=True)

    def drag(self, x, y0, y1):
        # ゆっくり動かし、止めてから離す（慣性で流れないように。skillcap.py の実測値）
        subprocess.run([CTL, 'drag', *(str(round(v / 2)) for v in (x, y0, y1)), '700', '150', '600', '1'], check=True)


class Session:
    """撮る・確かめる・押す。押すのは tap() だけで、直前に見た画面と ALLOW の両方に合わなければ止まる"""

    def __init__(self, dev):
        self.dev, self.screen, self.fresh = dev, '?', False
        self.path = self.im = self.a = self.t = None

    def look(self):
        self.path, self.im = self.dev.shot()
        self.a, self.t = arr(self.im), ocr(self.path)
        self.screen, self.fresh = screen_of(self.t), True
        return self.screen

    def expect(self, want, tries=6):
        for _ in range(tries):
            time.sleep(self.dev.wait)
            if self.look() == want:
                return
        raise Stop(f'画面が {want} にならない（今は {self.screen}）: {self.path}')

    def _guard(self, screen, what):
        if self.screen != screen or not self.fresh:
            raise Stop(f'{what} の前の画面が {screen} と確かめられていない（{self.screen}）')
        self.fresh = False      # 1回押したら、次に押す前にもう一度見る

    def tap(self, role, x, y):
        screen, (x0, y0, x1, y1) = ALLOW[role]
        if not (x0 <= x <= x1 and y0 <= y <= y1):
            raise Stop(f'{role} の押してよい範囲の外 ({x}, {y})')
        self._guard(screen, role)
        self.dev.tap(x, y)

    def scroll(self, pane, dist):
        """中身を上へ dist px 送る。実際に動いた量を返す"""
        screen, x, y0, y1 = PANES[pane][:4]
        dist = min(dist, y1 - y0 - 180)
        before = self.a
        self._guard(screen, pane + ' を送る')
        self.dev.drag(x, y1 - 70, y1 - 70 - dist)
        self.expect(screen)
        s = shift_of(before, self.a, pane)
        if s is None:
            raise Stop(f'{pane} を送ったあと、どれだけ動いたか分からない（撮り漏れを防ぐため止まる）: {self.path}')
        return s


# ---------- 記録 ----------

class Book:
    COLS = ['file', 'cardId', 'name', 'rarity', 'kind', 'order', 'label_ocr', 'note']

    def __init__(self, stamp, dry):
        self.stamp, self.dry, self.done, self.rows = stamp, dry, set(), []
        self.dirs = {d: os.path.join(ROOT, d, 'auto', stamp) for d in ('effects', 'abilities')}
        for d in self.dirs.values():
            p = os.path.join(d, 'manifest.tsv')
            if not os.path.exists(p):
                continue
            with open(p, encoding='utf-8') as f:
                for line in f.read().splitlines()[1:]:
                    r = dict(zip(self.COLS, line.split('\t')))
                    if r.get('kind') == 'done':
                        self.done.add((r['cardId'], r['label_ocr']))

    def row(self, d, *v):
        v = [re.sub(r'[\t\n]', ' ', str(x)) for x in v]
        self.rows.append((d, *v))
        if self.dry:
            return
        os.makedirs(self.dirs[d], exist_ok=True)
        p = os.path.join(self.dirs[d], 'manifest.tsv')
        new = not os.path.exists(p)
        with open(p, 'a', encoding='utf-8') as f:
            if new:
                f.write('\t'.join(self.COLS) + '\n')
            f.write('\t'.join(v) + '\n')

    def save(self, im, card, kind, order, label='', note=''):
        d = KIND_DIR[kind]
        f = f'{card["cardId"]}-{kind}-{order:02d}.png'
        if not self.dry:
            os.makedirs(self.dirs[d], exist_ok=True)
            im.save(os.path.join(self.dirs[d], f))
        self.row(d, f, card['cardId'], card['name'], card['rarity'], kind, order, label, note)

    def finish(self, card, kind, n):
        self.done.add((card['cardId'], kind))
        self.row(KIND_DIR[kind], '', card['cardId'], card['name'], card['rarity'], 'done', n, kind, '')

    def miss(self, d, card, why):
        self.row(d, '', card.get('cardId', ''), card.get('name', ''), card.get('rarity', ''), 'skip', '', '', why)


# ---------- 絞り込み ----------

def button(s, label):
    """絞り込みのボタンを、文字が同じもの（濁点の違いだけは許す）で探す"""
    x0, y0, x1, y1 = ALLOW['条件'][1]
    return [(x, y) for t, x, y in s.t if plain(t) == plain(label) and x0 <= x <= x1 and y0 <= y <= y1]


def press_filter(s, label):
    hit = button(s, label)
    if len(hit) != 1:
        raise Stop(f'絞り込みの「{label}」が{len(hit)}個見つかった: {s.path}')
    x, y = hit[0]
    x = min((163, 402, 640), key=lambda c: abs(c - x))
    s.tap('条件', x, y)
    s.expect('filter')
    if not lit(s.a, x, y):
        raise Stop(f'絞り込みの「{label}」が点灯しない: {s.path}')


def set_filter(s, rarity=None, ctype=None):
    """絞り込みを付け替える。rarity が無ければ解除だけ"""
    s.tap('絞り込みを開く', 630, 1399)
    s.expect('filter')
    s.tap('しぼりこみタブ', 598, 422)
    s.expect('filter')
    s.tap('リセット', 652, 1467)
    s.expect('filter')
    if any(lit(s.a, x, y) for x in (163, 402, 640) for y in (571, 811, 899, 987, 1075, 1163, 1251, 1339)):
        raise Stop(f'リセットしても点灯が残っている: {s.path}')
    if rarity:
        press_filter(s, rarity)
        for _ in range(3):
            if button(s, ctype):
                break
            s.scroll('filter', 480)
        press_filter(s, ctype)
    s.tap('OK', 562, 1577)
    s.expect('list')


# ---------- 1枚を撮る ----------

def walk(s, find, visit, pitch):
    """枠を上から順に全部まわる。送った量から通しの位置を付けて二重を避け、段の間隔が飛んでいたら撮り漏れとして止まる。
    find は (上端, 下端, 種類) を返す。種類が None の枠は数えるだけで開かない。返り値は開いた件数"""
    off, base, seen = 0, None, []
    if any(plain('がありません') in plain(t) and 1100 <= y <= 1230 for t, x, y in s.t):
        return 0        # 「能力がありません」（フレリアSSR。2026-12-24 実機）
    first = find(s.a)
    if not first or first[0][0] > 850:
        raise Stop(f'枠が見つからないか、いちばん上から始まっていない: {s.path}')
    for _ in range(40):
        for y0, y1, key in find(s.a):
            base = y0 if base is None else base
            pos = y0 + off - base
            if any(k == key and abs(p - pos) < 30 for p, k in seen):
                continue
            seen.append((pos, key))
            if key is not None:
                visit(sum(k is not None for _, k in seen), (y0 + y1) // 2, key)
        if at_bottom(s.a, 'detail'):
            ys = sorted({p for p, _ in seen})
            if any(b - a > pitch + 15 for a, b in zip(ys, ys[1:])) or base + ys[-1] - off + 2 * pitch < last_edge(s.a):
                raise Stop(f'枠を見落としている（段の位置 {ys}）: {s.path}')
            return sum(k is not None for _, k in seen)
        moved = s.scroll('detail', 390)
        if moved < 20:
            raise Stop(f'最下部でないのに送れない: {s.path}')
        off += moved
    raise Stop('40回送っても最下部に着かない')


def shoot_abilities(s, book, card):
    book.save(s.im, card, 'abilities', 0, '一覧')

    def find(a):
        # 右列のⅡの枠は地の色に近く、途切れて見える。段は左列で決め、右はアイコンの有無で判断する
        return [(p, q, c) for p, q in boxes(a, 45, 385, 87) for c in (0, 1)
                if c == 0 or a[p + 15:q - 15, 424:478].std((0, 1)).max() > 20]

    def visit(i, y, col):
        s.tap('能力の枠', (215, 586)[col], y)
        s.expect('ability')
        name = ''.join(t for t, x, y2 in s.t if 885 <= y2 <= 918)
        book.save(s.im, card, 'abilities', i, name)
        s.tap('能力詳細をとじる', 414, 1199)
        s.expect('detail')
    return walk(s, find, visit, 98)


def shoot_events(s, book, card):
    book.save(s.im, card, 'events', 0, '一覧')
    shots = [0]

    def find(a):
        return [(p, q, 'lens' if is_lens(a, (p + q) // 2) else None) for p, q in boxes(a, 45, 700, 65)]

    def visit(i, y, _):
        row = ''.join(t for t, x, y2 in s.t if abs(y2 - y) < 20 and x < 700)
        s.tap('虫めがね', 732, y)
        s.expect('event')
        while True:
            shots[0] += 1
            book.save(s.im, card, 'events', shots[0], row, f'イベント{i}')
            if at_bottom(s.a, 'event'):
                break
            if s.scroll('event', 700) < 20:
                raise Stop(f'イベント詳細を最下部まで送れない: {s.path}')
        s.tap('イベント詳細をとじる', 414, 1577)
        s.expect('detail')
    return walk(s, find, visit, 76)


def shoot_effects(s, book, card):
    for n in range(1, 31):
        book.save(s.im, card, 'effects', n)
        if at_bottom(s.a, 'detail'):
            return n
        if s.scroll('detail', 400) < 20:
            break
    raise Stop(f'効果を最下部まで送れない: {s.path}')


SHOOT = {'effects': shoot_effects, 'abilities': shoot_abilities, 'events': shoot_events}


def capture(s, book, card, kinds):
    for kind in kinds:
        if (card['cardId'], kind) in book.done:
            continue
        if kind == 'status':
            lv = level_of(s.t)
            book.save(s.im, card, kind, 1, f'Lv.{lv[0]}/{lv[1]}' if lv else '')
            n = 1
        else:
            s.tap('タブ', *TABS[kind])
            s.expect('detail')
            if not lit(s.a, *TABS[kind], half=60):
                raise Stop(f'タブが切り替わっていない（{kind}）: {s.path}')
            n = SHOOT[kind](s, book, card)
        book.finish(card, kind, n)
        log(f'  {card["name"]}（{card["rarity"]}）{kind}: {n}件')


def not_max(s, card):
    """4凸・Lv上限でなければ、その理由"""
    c, lv = coins(s.a, COIN_X, 499, 5), level_of(s.t)
    bar = any('MAX' in t for t, x, y in s.t if 575 <= y <= 612)
    top = MAX_LV[card['rarity']]
    if c == 4 and (lv == (top, top) or (lv is None and bar)):
        return ''
    return f'最大でない（{c}凸・Lv{lv[0]}/{lv[1]}）' if lv else f'最大と確かめられない（{c}凸・Lvが読めない）'


def owned(t):
    """一覧の右下「所持数 7/445」の左の数（絞り込んだあとの枚数）"""
    m = re.search(r'(\d+)\s*/\s*\d+', ' '.join(s for s, x, y in t if 1545 <= y <= 1595 and x > 560))
    return int(m[1]) if m else None


def run_group(s, book, matcher, group, kinds, limit):
    """同じレアリティ・タイプの対象をまとめて撮る。返り値は (撮れた枚数, 撮れなかった理由)"""
    rarity, ctype = group[0]['rarity'], group[0]['cardType']
    folder = KIND_DIR[kinds[0]]
    todo, why, got, opened, off, base = {c['cardId']: c for c in group}, {}, 0, set(), 0, None
    log(f'{rarity}・{ctype}：{"、".join(c["name"] for c in group)}')
    set_filter(s, rarity, ctype)

    def visit(row, col, x, y):
        """1枚を調べて、対象なら撮る。撮り終えたら True"""
        sc, c = matcher.best(s.im, x, y)
        if sc <= LO:
            book.miss(folder, {'name': f'{rarity}・{ctype} の{row + 1}段目{col + 1}列目', 'rarity': rarity},
                      f'未登録・後で撮るかも（絵柄の一致 {sc:.2f}）')
            return False
        if sc >= HI and c['cardId'] not in todo:
            return False
        cand = [c] if sc >= HI else list(todo.values())
        n_coin = coins(s.a, [x + 15 + 17 * k for k in range(4)], y + 176)
        if n_coin != 4 and kinds == ['status']:
            # 同じカードをもう1枚持っているかもしれないので、対象には残す
            if sc >= HI:
                why[c['cardId']] = f'4凸でない（{n_coin}凸）'
            return False
        s.tap('カード', x + CARD_W // 2, y + CARD_H // 2)
        s.expect('detail')
        seen = detail_name(s.t)
        k = max(cand, key=lambda v: name_score(seen, v['name']))
        score, ok = name_score(seen, k['name']), False
        if score < (.5 if sc >= HI else .8):
            log(f'  絵柄 {sc:.2f} のカードは「{seen}」。対象ではないので閉じる')
            if sc >= HI:
                why[k['cardId']] = f'開いたらカード名が違った（画面「{seen}」）'
        else:
            bad = not_max(s, k) if 'status' in kinds else ''
            capture(s, book, k, [v for v in kinds if not (bad and v == 'status')])
            if bad:
                why[k['cardId']] = bad
            else:
                ok = True
                del todo[k['cardId']]
                why.pop(k['cardId'], None)
        s.tap('詳細をとじる', 414, 1577)
        s.expect('list')
        return ok

    for _ in range(40):
        for y in card_rows(s.a):
            base = y if base is None else base
            row = round((y + off - base) / CARD_PITCH)
            for col, x in enumerate(COL_X):
                if (row, col) in opened or not todo or not has_card(s.a, x, y):
                    continue
                opened.add((row, col))
                got += visit(row, col, x, y)
                if got >= limit:
                    return got, why
        if not todo or at_bottom(s.a, 'list'):
            break
        moved = s.scroll('list', 620)
        if moved < 20:
            raise Stop(f'一覧の最下部でないのに送れない: {s.path}')
        off += moved
    if todo and owned(s.t) != len(opened):
        log(f'  ⚠️ 一覧で見た枚数 {len(opened)} が所持数 {owned(s.t)} と合わない。見落としがあるかもしれない')
        why.update({cid: why.get(cid, '一覧に見つからない') + '（一覧の見落としの疑いあり）' for cid in todo})
    for cid, c in todo.items():
        book.miss(folder, c, why.setdefault(cid, '一覧に見つからない（持っていないか、絵柄が違う）'))
    return got, why


# ---------- 対象と始める前の確認 ----------

def pick_cards(cards, a):
    out = [c for c in cards if not c['stats']] if a.empty_stats else []
    for w in filter(None, (a.cards or '').split(',')):
        name, _, rar = w.strip().partition(':')
        hit = [c for c in cards if name in (c['cardId'], c['name']) and rar in ('', c['rarity'])]
        if not hit:
            sys.exit(f'カード「{w}」がサイトのDBに無い（名前はDBの表記どおり、レアリティは「フレリア:SSR」の形）')
        out += [c for c in hit if c not in out]
    if not out:
        sys.exit('対象のカードが無い。--cards か --empty-stats を付ける')
    return out


def check_phone():
    lock = ''
    if os.path.exists(LOCK):
        with open(LOCK, encoding='utf-8') as f:
            lock = f.read()
    if 'アシストカード' not in lock:
        sys.exit('ops/phone.lock が「アシストカード」で取られていない。README の「アシストカードの自動撮影」の手順で取ってから回す')
    now = datetime.datetime.now()
    if 90 <= now.hour * 60 + now.minute < 390:
        sys.exit('01:30〜06:30 はスマホを使わない')
    if not os.path.exists(PHONE_OK) or subprocess.run([sys.executable, PHONE_OK], capture_output=True).returncode == 0:
        sys.exit('phone-ok が相性検証の撮影を許している。相性検証の監督員に stop にしてもらってから回す')
    if subprocess.run(['pgrep', '-f', 'night.sh'], capture_output=True).returncode == 0:
        sys.exit('night.sh（相性検証の夜の撮影）が動いている')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cards', help='カード名か cardId をカンマ区切り。レアリティは「フレリア:SSR」')
    ap.add_argument('--empty-stats', action='store_true', help='サイトのDBでステータスが空のカード全部')
    ap.add_argument('--kinds', default='status', help='status,effects,abilities,events（既定 status）')
    ap.add_argument('--max', type=int, default=999, help='この枚数を撮ったら止める')
    ap.add_argument('--resume', metavar='開始日時', help='前の回のフォルダ名。撮り終えたカードを飛ばして続ける')
    ap.add_argument('--dry-run', action='store_true', help='スマホに触らず、模擬のスマホで回す。何も保存しない')
    a = ap.parse_args()
    asked = a.kinds.split(',')
    if set(asked) - set(KINDS):
        sys.exit(f'--kinds は {",".join(KINDS)} から選ぶ')
    kinds = [k for k in KINDS if k in asked]
    if a.resume and not any(os.path.isdir(os.path.join(ROOT, d, 'auto', a.resume)) for d in ('effects', 'abilities')):
        sys.exit(f'前の回 {a.resume} のフォルダが無い')
    with open(os.path.join(REPO, 'src/data/assist-cards.json'), encoding='utf-8') as f:
        cards = json.load(f)['cards']
    book = Book(a.resume or datetime.datetime.now().strftime('%Y%m%d-%H%M%S'), a.dry_run)
    targets = [c for c in pick_cards(cards, a) if any((c['cardId'], k) not in book.done for k in kinds)]
    if not targets:
        sys.exit('対象は前の回で全部撮り終えている')
    if not os.path.exists(JOCR):
        log('jocr をビルドします')
        subprocess.run(['swiftc', '-O', JOCR + '.swift', '-o', JOCR], check=True)
    tmp = os.path.join(ROOT, 'effects/auto/_tmp')
    os.makedirs(tmp, exist_ok=True)
    if a.dry_run:
        from cardcap_mock import MockPhone
        dev = MockPhone(tmp)
    else:
        check_phone()
        dev = Phone(tmp)
    groups = {}
    for c in targets:
        groups.setdefault((c['rarity'], c['cardType']), []).append(c)
    log(f'対象 {len(targets)}枚・{len(groups)}組（{",".join(kinds)}）')
    s, matcher, got, why, end, t0 = Session(dev), Matcher(cards), 0, {}, '全部まわった', time.time()
    try:
        if s.look() == 'detail':        # 前の回が詳細を開いたまま止まった続き
            s.tap('詳細をとじる', 414, 1577)
            s.expect('list')
        if s.screen != 'list':
            raise Stop(f'「アシストカード一覧」から始める（今は {s.screen}）: {s.path}')
        for g in groups.values():
            n, w = run_group(s, book, matcher, g, kinds, a.max - got)
            got += n
            why.update(w)
            if got >= a.max:
                end = f'--max {a.max} に達した'
                break
        set_filter(s)       # 絞り込みを解除して終わる
    except (Stop, subprocess.CalledProcessError) as e:
        end = f'止まった：{e}'
    names = {c['cardId']: f'{c["name"]}（{c["rarity"]}）' for c in cards}
    log(f'終了 {got}枚 {round(time.time() - t0)}秒 理由：{end}')
    for cid, w in why.items():
        log(f'  撮れなかった {names[cid]}：{w}')
    if a.dry_run:
        for r in book.rows:
            print('\t'.join(r))
        log('ドライラン。スマホには触らず、撮影フォルダには何も残していない')
    else:
        log('出力 ' + ' '.join(d for d in book.dirs.values() if os.path.isdir(d)) + f'　続きは --resume {book.stamp}')
    return 2 if end.startswith('止まった') else 0


if __name__ == '__main__':
    sys.exit(main())
