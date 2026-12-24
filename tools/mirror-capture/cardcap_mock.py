"""cardcap.py --dry-run 用の模擬のスマホ。画面調べ（2026-12-24、白凰）の画像を、押した場所に応じて返す。

画像は公開リポジトリに入れないので、撮ったMacの ~/Pictures/lmf-capture/ にあるものを使う。
続きの画面が無いところ（効果・能力の下のほう、絞り込みの点灯）は、手元の画像をつないで作る。
知らない場所を押したら、その時点で失敗にする（押してはいけない場所を押していないことの確認を兼ねる）。
"""
import os
import sys

from PIL import Image

ROOT = os.path.expanduser('~/Pictures/lmf-capture')
SURVEY = os.path.join(ROOT, 'effects/auto/_survey-20261224')


def load(p):
    if not os.path.exists(p):
        sys.exit(f'ドライラン用の画像が無い: {p}')
    return Image.open(p).convert('RGB')


def survey(n):
    return load(os.path.join(SURVEY, n))


def scrolled(top, donor, shift):
    """top を shift px 送った続きの画面。足りない下側は donor の下側で埋め、スクロールバーは最下部にする"""
    im = top.copy()
    im.paste(top.crop((30, 832 + shift, 775, 1524)), (30, 832))
    im.paste(donor.crop((30, 1524 - shift, 775, 1524)), (30, 1524 - shift))
    im.paste((115, 112, 99), (786, 842, 795, 1300))
    im.paste((246, 236, 187), (786, 1300, 795, 1506))
    return im


class MockPhone:
    wait = 0

    def __init__(self, tmp):
        self.tmp, self.n, self.state, self.back, self.on = tmp, 0, 'list', '', set()
        old = os.path.join(ROOT, 'abilities/done/2026-10-31')
        effects, abilities = survey('08-hakuou.png'), survey('09-ability.png')
        self.img = {
            'list': survey('01-list.png'),
            'list:SSR:ライバル': survey('06-ssr-rival.png'),
            'filter:sort': survey('03-filter.png'),
            'filter': survey('04-filter-tab.png'),
            'filter:lit': survey('05-selected.png'),
            'effects': effects,
            'effects2': scrolled(effects, load(os.path.join(ROOT, 'effects/done/2026-10-31/20261031-172050.png')), 396),
            'abilities': abilities,
            'abilities2': scrolled(abilities, load(os.path.join(old, '20261031-214057.png')), 293),
            'ability': load(os.path.join(old, '20261031-211020.png')),
            'events': survey('10-event.png'),
            'event': survey('11-event-detail.png'),
        }

    def shot(self):
        self.n += 1
        st = self.state
        if st == 'list' and self.on:
            st = 'list:' + ':'.join(sorted(self.on, key=lambda v: v != 'SSR'))
            if st not in self.img:
                sys.exit(f'模擬のスマホに {st} の画面が無い（ドライランは --cards 白凰 で回す）')
        im = self.img[st].copy()
        if st == 'filter':
            for k, box in (('SSR', (295, 540, 508, 605)), ('ライバル', (295, 957, 508, 1022))):
                if k in self.on:
                    im.paste(self.img['filter:lit'].crop(box), box)
        p = os.path.join(self.tmp, f'mock{self.n % 3}.png')
        im.save(p)
        return p, im

    def tap(self, x, y):
        def at(x0, y0, x1, y1):
            return x0 <= x <= x1 and y0 <= y <= y1
        st, new = self.state, None
        if st == 'list':
            if at(560, 1375, 703, 1425):
                new = 'filter:sort'
            elif self.on and at(179, 318, 319, 511):
                new = 'effects'
        elif st in ('filter:sort', 'filter'):
            if at(450, 395, 746, 450):
                new = 'filter'
            elif at(450, 1535, 675, 1620):
                new = 'list'
            elif st == 'filter' and at(547, 1440, 757, 1497):
                self.on.clear()
                new = st
            elif st == 'filter' and at(298, 543, 505, 600):
                self.on ^= {'SSR'}
                new = st
            elif st == 'filter' and at(298, 960, 505, 1017):
                self.on ^= {'ライバル'}
                new = st
        elif st in ('ability', 'event'):
            if at(302, 1158, 526, 1243) if st == 'ability' else at(302, 1535, 526, 1620):
                new = self.back
        elif at(302, 1535, 526, 1620):
            new = 'list'
        elif at(40, 748, 262, 805):
            new = 'effects'
        elif at(303, 748, 525, 805):
            new = 'abilities'
        elif at(566, 748, 788, 805):
            new = 'events'
        elif st.startswith('abilities') and at(37, 838, 767, 1524):
            self.back, new = st, 'ability'
        elif st == 'events' and (at(710, 998, 755, 1045) or at(710, 1300, 755, 1348)):
            self.back, new = st, 'event'
        if new is None:
            raise AssertionError(f'押してはいけない場所を押した: {st} ({x}, {y})')
        self.state = new

    def drag(self, x, y0, y1):
        if self.state in ('effects', 'abilities') and y1 < y0:
            self.state += '2'
