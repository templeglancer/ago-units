#!/usr/bin/env python3
"""Build the Lexicon page: lexicon.html + lexicon.js.

Every Tolkien word Eldamo records (Elvish, Dwarvish, Mannish, the Black Speech;
not the fan-made Neo- forms), cross-referenced with where the game uses it:
unit, settlement, building, retinue, trait and event names and texts, read
from the committed pages (so it runs without the game files). Also adds the
Lexicon link to every page's side rail and keeps site.css?v= in step.

  - Eldamo XML  https://eldamo.org  (Paul Strack, CC BY 4.0)

usage: py -3 build-lexicon.py [--eldamo E:/Elvish-Dict/eldamo-data.xml]
Run after `node build.js` (it reads the pages build.js writes).
"""
import argparse, collections, hashlib, html, json, os, re, unicodedata, urllib.parse
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))

SKIP_LANGS = {'np', 'nq', 'ns', 'teng', 'cir', 'sar'}  # fan-made Neo- forms, writing systems
SKIP_SPEECH = {'phoneme', 'phonetic-rule', 'phonetic-group', 'grammar', 'phonetics', 'text'}
# Which word wins when one spelling means several: Tolkien's final (1950-73) conception first.
LANG_RANK = ['s', 'q', 'ad', 'kh', 'bs', 'roh', 'wes', 't', 'nan', 'av', 'dun', 'eas', 'ent', 'val', 'wos', 'ed',
             'os', 'norths', 'aq', 'at', 'van', 'p', 'pad', 'khx',
             'n', 'mq', 'ilk', 'on', 'mt', 'dan', 'lem', 'tal', 'lin', 'maq', 'mp',
             'g', 'eq', 'en', 'et', 'eilk', 'ep', 'un']
PROTO = ['p', 'os', 'at', 'aq', 'mp', 'on', 'maq', 'ep', 'pad']  # where a bare "derived from" form lives
PROPER = {'masc-name', 'fem-name', 'place-name', 'proper-name', 'collective-name', 'family-name'}
GROUP = {'ad': 'mannish', 'pad': 'mannish', 'wes': 'mannish', 'roh': 'mannish', 'dun': 'mannish', 'eas': 'mannish',
         'ed': 'mannish', 'wos': 'mannish', 'kh': 'other', 'khx': 'other', 'bs': 'other', 'val': 'other',
         'ent': 'other', 'un': 'other'}
SPEECH = {'n': 'noun', 'vb': 'verb', 'adj': 'adjective', 'adv': 'adverb', 'pron': 'pronoun', 'prep': 'preposition',
          'conj': 'conjunction', 'interj': 'interjection', 'pref': 'prefix', 'suf': 'suffix', 'root': 'root',
          'masc-name': 'masculine name', 'fem-name': 'feminine name', 'place-name': 'place name',
          'proper-name': 'proper name', 'collective-name': 'name of a people', 'family-name': 'family name',
          'phrase': 'phrase', 'cardinal': 'number', 'ordinal': 'ordinal', 'fraction': 'fraction',
          'article': 'article', 'particle': 'particle', 'collective-noun': 'collective noun'}
KINDS = ['unit', 'place', 'province', 'faction', 'building', 'hero', 'retinue', 'trait', 'event']


def fold(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')
    return s.casefold().replace('’', "'").replace('ñ', 'n')


def grab(f, n):
    s = open(os.path.join(HERE, f), encoding='utf-8').read()
    return json.JSONDecoder().raw_decode(s, s.index('const %s = ' % n) + len(n) + 9)[0]


# --------------------------------------------------------------- Eldamo
def load(path):
    root = ET.parse(path).getroot()
    langs, period = {}, {}

    def walk(e, per):
        for c in e:
            if c.tag == 'language-cat':
                walk(c, c.get('id') or per)
            elif c.tag == 'language':
                langs[c.get('id')] = c.get('name'); period[c.get('id')] = per or 'late'
                walk(c, per)
    walk(root, None)
    sources = {s.get('prefix'): s.get('name') for s in root.iter('source')}

    words, parent = [], {}

    def collect(node, par):
        for c in node:
            if c.tag == 'word':
                ok = (c.get('l') not in SKIP_LANGS and c.get('speech') not in SKIP_SPEECH
                      and '!' not in (c.get('mark') or '') and c.get('page-id'))
                if ok:
                    words.append(c)
                    if par is not None:
                        parent[c] = par
                collect(c, c if ok else par)
            elif c.tag in ('language', 'language-cat'):
                collect(c, None)
    collect(root, None)
    return root, langs, period, sources, words, parent


def best(ws, proper=False):
    return min(ws, key=lambda w: (proper and w.get('speech') not in PROPER, not w.get('gloss'),
                                  LANG_RANK.index(w.get('l')) if w.get('l') in LANG_RANK else 99))


# --------------------------------------------------------------- the game's words
def game_items():
    """(kind, label, href, name, text) for everything on the site that has a name."""
    items = []
    regs = grab('regions.html', 'REG')
    for u in grab('units.html', 'UNITS'):
        items.append(('unit', u['name'], 'units.html#' + u['slug'], u['name'], u.get('descr') or ''))
    seen_prov = set()
    for r in regs:
        items.append(('place', r['name'], 'regions.html#' + r['slug'], r['name'], ''))
        if r['prov'] not in seen_prov:
            seen_prov.add(r['prov'])
            items.append(('province', r['prov'], 'regions.html#' + r['slug'], r['prov'], ''))
    for f in grab('factions.html', 'FAC'):
        items.append(('faction', f['name'], 'factions.html#' + f['slug'], f['name'], f.get('descr') or ''))
    for b in grab('buildings.html', 'BLD'):
        items.append(('building', b['name'], 'buildings.html#' + b['slug'], b['name'], b.get('desc') or ''))
    for h in grab('characters.html', 'HE'):
        if h.get('n') and h.get('slug'):
            items.append(('hero', h['n'], 'characters.html#' + h['slug'], h['n'], ''))
    for a in grab('characters.html', 'AN'):
        items.append(('retinue', a['name'], 'characters.html#' + a['slug'], a['name'], a.get('desc') or ''))
    for t in grab('characters.html', 'TR'):
        items.append(('trait', t['name'], 'characters.html#' + t['slug'], ' '.join(l['name'] for l in t['levels']),
                      ' '.join(l.get('desc') or '' for l in t['levels'])))
    for e in grab('annals.html', 'EV'):
        items.append(('event', e['t'], 'annals.html?q=' + urllib.parse.quote(e['t']), e['t'], e.get('d') or ''))
    return items


TOKEN = re.compile(r"[^\W\d_][\w’'-]*")
PHRASE = re.compile(r"[A-ZÀ-ÞĀ-Ž][\w’'-]+(?:(?: | ?-)(?:(?:i|e|en|in|na|nu|o|an|dîn|a|di|uin|ned|en)[ -])?[A-ZÀ-ÞĀ-Ž][\w’'-]+)+")


def candidates(s, whole):
    out = [s] if whole else []
    out += PHRASE.findall(s)
    for t in TOKEN.findall(s):
        t = re.sub(r"[’']s$", '', t).strip("-'’")
        out.append(t)
        if '-' in t:
            out += t.split('-')
    return out


def scan(words, items, period):
    eng = set()  # every lowercase word in the game's prose is English, never a match on its own
    for it in items:
        eng.update(w for w in TOKEN.findall(it[4]) if w.islower())
    head, var = collections.defaultdict(list), collections.defaultdict(list)
    for w in words:
        hf = fold(w.get('v'))
        head[hf].append(w)
        for r in w.findall('ref'):
            for v in [r.get('v')] + [i.get('v') for i in r.findall('inflect') if i.get('v')]:
                if v and fold(v) != hf:
                    var[fold(v)].append(w)

    def look(c, from_name):
        k = fold(c.strip())
        if len(k) < 3:
            return None
        cap = c[:1].isupper()
        ws = head.get(k, []) + var.get(k, [])  # Ered Luin: Sindarin plural of orod beats the 1930s root ERED
        if not ws:
            return None
        # common words from Tolkien's earliest notes, reconstructed proto-forms and roots are false friends
        # far more often than sources (Khan, Baron, Lute, Thain), so only names count there
        ws = [w for w in ws if w.get('speech') in PROPER or not (
            period.get(w.get('l')) == 'early' or w.get('l') in PROTO or w.get('speech') == 'root')]
        if not ws:
            return None
        w = best(ws, proper=cap)
        proper, nonascii, multi = w.get('speech') in PROPER, any(ord(x) > 127 for x in c), ' ' in c.strip()
        english = c.lower() in eng and not nonascii
        if from_name:
            ok = proper or nonascii or multi or (not english and len(k) > 3)
        else:
            ok = (proper and cap) or (nonascii and not english)
        return w if ok else None

    uses = collections.defaultdict(lambda: [[], []])  # word -> [strong item ids, mention item ids]
    seen = set()
    for n, it in enumerate(items):
        if (it[0], it[1]) in seen:  # two units of one name (different factions) show once
            continue
        seen.add((it[0], it[1]))
        strong = {look(c, True) for c in candidates(it[3], True)} - {None}
        weak = {look(c, False) for c in candidates(it[4], False)} - {None} - strong
        for w in strong:
            uses[w][0].append(n)
        for w in weak:
            uses[w][1].append(n)
    return uses


# --------------------------------------------------------------- notes
def notes_html(w, pid_of_lv):
    t = w.findtext('notes')
    if not t:
        return ''
    paras = re.findall(r'<p>.*?</p>', t, re.S)[:2]
    s = ''.join(paras) or t

    def a(m):
        l, v = re.search(r'l="([^"]*)"', m.group(0)), re.search(r'v="([^"]*)"', m.group(0))
        v = html.unescape(v.group(1)) if v else ''
        pid = pid_of_lv.get(((l.group(1) if l else w.get('l')), v))
        return ('<a href="#w-%s">%s</a>' % (pid, html.escape(v))) if pid else html.escape(v)
    s = re.sub(r'<a\s+l="[^"]*"[^>]*/>|<a\s+v="[^"]*"[^>]*/>', a, s)
    s = re.sub(r'<a\s+href="\.\./[^"]*"[^>]*>(.*?)</a>', r'\1', s)  # Eldamo-internal pages
    s = re.sub(r'</?(?!(?:p|i|b|em|strong|a|br)\b)[a-z][^>]*>', '', s)
    return s if len(s) < 2400 else s[:s.find('</p>') + 4] if '</p>' in s else ''


# --------------------------------------------------------------- build
def build(path):
    root, langs, period, sources, words, parent = load(path)
    idx = {w: i for i, w in enumerate(words)}
    by_lv = {}
    for w in words:
        by_lv.setdefault((w.get('l'), w.get('v')), w)
    pid_of_lv = {k: w.get('page-id') for k, w in by_lv.items()}
    children = collections.defaultdict(list)
    for c, p in parent.items():
        children[p].append(c)

    items = game_items()
    uses = scan(words, items, period)
    used_items = sorted({n for u in uses.values() for n in u[0] + u[1]})
    item_ix = {n: i for i, n in enumerate(used_items)}

    out = []
    for w in words:
        l, v = w.get('l'), w.get('v')
        e = {'i': int(w.get('page-id')), 'l': l, 'v': v}
        if w.get('speech'): e['p'] = w.get('speech')
        if w.get('gloss'): e['g'] = w.get('gloss')
        if w.get('mark'): e['m'] = w.get('mark')
        el = []
        for x in w.findall('element'):
            t = by_lv.get((x.get('l') or l, x.get('v')))
            el.append(idx[t] if t is not None else x.get('v'))
        if el: e['e'] = el
        dv = []
        for x in w.findall('deriv') + [d for r in w.findall('ref') for d in r.findall('deriv')]:
            t = by_lv.get((x.get('l'), x.get('v'))) if x.get('l') else next(
                (by_lv[(pl, x.get('v'))] for pl in PROTO if (pl, x.get('v')) in by_lv), None)
            k = idx[t] if t is not None else x.get('v')
            if k not in dv: dv.append(k)
            if len(dv) == 2: break
        if dv: e['d'] = dv
        cg = [idx[t] for x in w.findall('cognate') for t in [by_lv.get((x.get('l'), x.get('v')))] if t is not None][:4]
        if cg: e['c'] = cg
        other = [idx[c] for c in children.get(w, [])][:4] + ([idx[parent[w]]] if w in parent else [])
        if other: e['o'] = other
        hf, forms = fold(v), []
        for r in w.findall('ref'):
            for i in r.findall('inflect'):
                fv = r.get('v')
                if fv and fold(fv) != hf and i.get('form') and all(f[0] != fv for f in forms):
                    forms.append([fv, i.get('form')])
        if forms: e['f'] = forms[:4]
        if w in uses:
            src = []
            for r in w.findall('ref'):
                p = (r.get('source') or '').split('/')[0]
                if p and p not in src: src.append(p)
            if src: e['s'] = src[:6]  # only for the game's words: for all of them it is a fifth of the file
            strong, weak = uses[w]
            e['u'] = [item_ix[n] for n in strong] + [item_ix[n] for n in weak[:12]]
            e['n'] = len(strong) + len(weak)
            e['k'] = len(strong)  # how many of u are names (the rest are mentions in texts)
            t = notes_html(w, pid_of_lv)
            if t: e['t'] = t
        out.append(e)

    L = {k: [langs[k], period.get(k, 'late'), GROUP.get(k, 'elvish')] for k in langs if k not in SKIP_LANGS}
    used_src = sorted({p for e in out for p in e.get('s', [])})
    data = {'L': L, 'S': {p: sources.get(p, p) for p in used_src}, 'SP': SPEECH, 'K': KINDS,
            'U': [[KINDS.index(items[n][0]), items[n][1], items[n][2]] for n in used_items], 'W': out}
    return data, len(uses)


# --------------------------------------------------------------- page
ICON = ('<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">'
        '<path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-4v14h4zM6 8h5v1.5H6zm0 3h5v1.5H6z"/></svg>')


def patch_rail(page):
    """Add the Lexicon link after Mechanics in a page's side rail (idempotent)."""
    if 'href="lexicon.html"' in page:
        return page
    m = re.search(r'<a href="mechanics.html"[^>]*>.*?</a>', page)
    return page[:m.end()] + '<a href="lexicon.html">' + ICON + 'Lexicon</a>' + page[m.end():] if m else page


def write_page(n_words, n_used, ver, ver_eld):
    shell = open(os.path.join(HERE, 'about.html'), encoding='utf-8').read()
    shell = shell.replace(' class="active" aria-current="page"', '')
    shell = patch_rail(shell).replace('<a href="lexicon.html">', '<a href="lexicon.html" class="active" aria-current="page">')
    shell = shell.replace('<title>AGO — About</title>', '<title>AGO — Lexicon</title>')
    shell = shell.replace('</style>', PAGE_CSS + '</style>', 1)
    head, rest = shell.split('<header>', 1)
    foot = rest[rest.index('<footer>'):]
    credit = ('<footer>Words, glosses and notes from <a class="x" href="https://eldamo.org" target="_blank" rel="noopener">Eldamo</a> '
              '%s by Paul Strack (CC BY 4.0) &middot; %s words, %s of them in the game' % (ver_eld, format(n_words, ','), n_used))
    foot = re.sub(r'<footer>.*?(?=<div id="lq")', lambda m: credit, foot, count=1, flags=re.S)
    body = PAGE_BODY.replace('{N}', format(n_words, ',')).replace('{U}', str(n_used))
    return head + body + foot.replace('</body>', '<script src="lexicon.js?v=%s"></script>\n<script>%s</script>\n</body>' % (ver, PAGE_JS))


PAGE_BODY = '''<header>
  <h1>AGO &mdash; Lexicon</h1>
  <p class="sub">The tongues of Middle-earth behind the names of the game &middot; Elvish, Dwarvish, Mannish and the Black Speech</p>
</header>

<main class="lex">
<p class="lx-intro">Tolkien named nearly everything in AGO in his own languages &mdash; the Galadhrim, Caras Galadhon, Minas Tirith, Barad-d&ucirc;r.
This lexicon holds <b>{N}</b> words he recorded; <b>{U}</b> of them appear in the game&rsquo;s units, places, buildings, retinue and scrolls.
Search in Elvish or English, or open a word to see what it is made of and where the game uses it.</p>
<div class="lx-bar">
  <input id="q" type="search" placeholder="Search Elvish or English &mdash; mellon, friend, Galadhrim&hellip;" autocomplete="off" spellcheck="false">
  <select id="lang"><option value="">All languages</option></select>
  <div class="seg" id="scope"><button data-s="ago" class="active">In the game</button><button data-s="all">All words</button></div>
  <label class="lx-early"><input type="checkbox" id="early"> earlier conceptions (1910&ndash;1950)</label>
</div>
<div class="lx-count" id="count"></div>
<div id="list"></div>
</main>

'''

PAGE_CSS = r'''
main.lex { max-width: 980px; --lxc: clamp(120px, 22vw, 200px); }
.lx-intro { max-width: none; color: var(--ink-soft); }
.lx-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0 6px; position: sticky; top: 0; z-index: 5;
  background: var(--parchment); padding: 8px 0; border-bottom: 1px solid var(--line); }
.lx-bar input[type=search] { flex: 1 1 280px; font: inherit; padding: 6px 10px; border: 1px solid var(--line-dark); background: #fffaf0; border-radius: 3px; }
.lx-bar select { font: inherit; padding: 5px 6px; border: 1px solid var(--line-dark); background: #fffaf0; border-radius: 3px; }
.seg { display: inline-flex; border: 1px solid var(--line-dark); border-radius: 3px; overflow: hidden; }
.seg button { font-family: var(--display); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; border: 0; padding: 7px 10px; background: #fffaf0; color: var(--ink-soft); cursor: pointer; }
.seg button.active { background: var(--accent); color: #fff; }
.lx-early { font-size: 13.5px; color: var(--ink-soft); }
.lx-count { font-size: 13px; font-style: italic; color: var(--ink-soft); margin: 4px 0 8px; }
.lx-lang { font-family: var(--display); font-weight: 700; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; color: var(--accent);
  border-bottom: 2px solid var(--line-dark); margin: 22px 0 4px; padding-bottom: 3px; }
.lx-lang span { font-family: var(--serif); font-weight: 400; font-size: 13px; letter-spacing: 0; text-transform: none; color: var(--ink-soft); margin-left: 8px; }
.lx { display: grid; grid-template-columns: var(--lxc) 1fr auto; gap: 2px 14px; align-items: baseline; padding: 7px 10px; border-bottom: 1px solid var(--line); cursor: pointer; }
.lx:hover { background: rgba(255,252,240,.7); }
.lx.open { background: var(--panel); border-bottom-color: transparent; box-shadow: inset 3px 0 var(--accent); padding-top: 14px; }
.lx-f { font-weight: 600; font-style: italic; }
.lx-f .mk { font-style: normal; color: var(--ink-soft); font-weight: 400; }
.lx-g { color: var(--ink); }
.lx-g .sp { color: var(--ink-soft); font-size: 13px; font-style: italic; margin-right: 6px; }
.lx.open .lx-f { font-size: 22px; line-height: 1.15; color: var(--accent); }
.lx.open .lx-g { font-size: 17px; }
.lx.open .lx-u { display: none; }
.lx-m { text-align: right; font-size: 12.5px; color: var(--ink-soft); white-space: nowrap; font-variant-numeric: tabular-nums; }
.lx-m .lc { margin-left: 8px; }
.lx-m .lc::before { content: ''; display: inline-block; border: 3px solid; border-color: inherit; border-radius: 50%; margin: 0 5px 1px 0; }
.p-late { border-color: #3d7a4f; } .p-middle { border-color: #a8741a; } .p-early { border-color: #a4472d; }
.lx-u { grid-column: 2 / 4; font-size: 13px; color: var(--ink-soft); }
/* the open entry: labels sit under the headword, text under the gloss */
.lx-d { background: var(--panel); box-shadow: inset 3px 0 var(--accent); border-bottom: 1px solid var(--line-dark); padding: 2px 10px 14px; font-size: 14.5px; line-height: 1.55; }
.lx-d .dl { display: grid; grid-template-columns: var(--lxc) minmax(0, 68ch); gap: 0 14px; align-items: baseline; padding: 3px 0; }
.lx-d .dl > b { font-family: var(--display); font-weight: 600; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-soft); }
.lx-d .sep { border-top: 1px solid var(--line); margin-top: 8px; padding-top: 10px; }
.lx-d a, .lx-d .go { color: var(--accent); text-decoration: none; cursor: pointer; }
.lx-d a:hover, .lx-d .go:hover { text-decoration: underline; }
.lx-d .notes p { margin: 0 0 6px; } .lx-d .notes p:last-child { margin: 0; }
.lx-d .use { display: grid; grid-template-columns: 6em 1fr; gap: 0 8px; align-items: baseline; }
.lx-d .use .kind { font-size: 12.5px; font-style: italic; }
.lx-d .use a { color: var(--ink); }
.lx-d .use a:hover { color: var(--accent); }
.lx-d .kind { color: var(--ink-soft); }
.lx-d .src { font-size: 12.5px; color: var(--ink-soft); }
.lx-more { display: block; margin: 12px auto; font: inherit; padding: 6px 14px; border: 1px solid var(--line-dark); background: #fffaf0; cursor: pointer; }
.lx-empty { padding: 18px; text-align: center; font-style: italic; color: var(--ink-soft); }
@media (max-width: 900px) { .lx-bar { position: static; } }  /* the rail becomes a sticky top bar there */
@media (max-width: 620px) { .lx { grid-template-columns: 1fr auto; } .lx-g { grid-column: 1 / 3; } .lx-u { grid-column: 1 / 3; } .lx-d .dl { grid-template-columns: 1fr; } }
'''

PAGE_JS = r'''
(function () {
var L = LEX.L, W = LEX.W, U = LEX.U, S = LEX.S, SP = LEX.SP, K = LEX.K;
var KL = { unit: 'Units', place: 'Settlements', province: 'Provinces', faction: 'Factions', building: 'Buildings',
  hero: 'Heroes', retinue: 'Retinue', trait: 'Traits', event: 'Annals' };
var PR = { late: 0, middle: 1, early: 2 };
var PROTO = { p: 1, aq: 1, at: 1, os: 1, pad: 1, mp: 1, maq: 1, on: 1, ep: 1 };  // reconstructed ancestors rank after the spoken tongues
function rank(w) { return PR[L[w.l][1]] * 2 + (PROTO[w.l] || 0); }
function fold(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\u2019]/g, "'"); }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
var byPid = {}, used = {}, counts = {};
W.forEach(function (w, i) {
  w.x = i; w.F = fold(w.v).replace(/^-+|-+$/g, ''); w.G = fold(w.g || ''); byPid[w.i] = i;
  w.Z = w.G.split(/[,;]\s*/).map(function (x) { return x.replace(/\([^)]*\)|[*?\[\]]/g, '').trim(); });
  counts[w.l] = (counts[w.l] || 0) + 1;
  if (w.n) used[w.l] = (used[w.l] || 0) + 1;
});
var LORDER = Object.keys(L).sort(function (a, b) {
  return (PR[L[a][1]] - PR[L[b][1]]) || ((used[b] || 0) - (used[a] || 0)) || L[a][0].localeCompare(L[b][0]);
});
var $q = document.getElementById('q'), $lang = document.getElementById('lang'), $early = document.getElementById('early');
LORDER.forEach(function (l) {
  if (!counts[l]) return;
  var o = document.createElement('option'); o.value = l;
  o.textContent = L[l][0] + (L[l][1] !== 'late' ? ' (' + L[l][1] + ')' : '') + ' \u2014 ' + counts[l];
  $lang.appendChild(o);
});
var st = { q: '', lang: '', scope: 'ago', early: false, open: {}, limit: 150 };

function wlink(k) {
  if (typeof k === 'string') return '<i>' + esc(k) + '</i>';
  var w = W[k];
  return '<span class="go" data-go="' + k + '"><i>' + esc(w.v) + '</i></span>' + (w.g ? ' \u201c' + esc(w.g) + '\u201d' : '');
}
function wlinkL(k) { return typeof k === 'string' ? wlink(k) : esc(L[W[k].l][0]) + ' ' + wlink(k); }
function chain(k, depth) {
  if (typeof k === 'string' || !depth) return wlinkL(k);
  var d = W[k].d;
  return wlinkL(k) + (d && d.length ? ' &lt; ' + chain(d[0], depth - 1) : '');
}
function dl(label, body, cls) { return '<div class="dl' + (cls ? ' ' + cls : '') + '"><b>' + label + '</b><div>' + body + '</div></div>'; }
function usesHtml(w, sep) {
  if (!w.u) return '';
  function group(ns, tail) {
    var by = {};
    ns.forEach(function (n) { var u = U[n]; (by[u[0]] = by[u[0]] || []).push(u); });
    var ks = Object.keys(by).sort(function (a, b) { return a - b; });
    return ks.map(function (k, i) {
      return '<div class="use"><span class="kind">' + KL[K[k]] + '</span><span>' + by[k].map(function (u) {
        return '<a href="' + esc(u[2]) + '">' + esc(u[1]) + '</a>'; }).join(', ') + (i === ks.length - 1 ? tail : '') + '</span></div>';
    }).join('');
  }
  var named = w.u.slice(0, w.k), told = w.u.slice(w.k), more = w.n - w.u.length;
  return (named.length ? dl('Named in the game', group(named, ''), sep ? 'sep' : '') : '') +
    (told.length ? dl('Mentioned in', group(told, more > 0 ? ' <span class="kind">and ' + more + ' more</span>' : ''), sep && !named.length ? 'sep' : '') : '');
}
function detail(w) {
  var h = '';
  if (w.e) h += dl('Made of', w.e.map(wlink).join(' + '));
  if (w.d) h += dl('From', w.d.map(function (k) { return chain(k, 3); }).join('; '));
  if (w.f) h += dl('Forms', w.f.map(function (f) { return '<i>' + esc(f[0]) + '</i> <span class="kind">' + esc(f[1]) + '</span>'; }).join(', '));
  if (w.c) h += dl('Cognates', w.c.map(wlinkL).join(', '));
  if (w.o) h += dl('Other conceptions', w.o.map(function (k) {
    return wlinkL(k) + ' <span class="kind">(' + L[W[k].l][1] + ')</span>'; }).join(', '));
  if (w.t) h += dl('Notes', w.t, 'notes' + (h ? ' sep' : ''));
  h += usesHtml(w, !!h);
  h += dl('Sources', (w.s ? w.s.map(function (p) { return '<span title="' + esc(S[p] || p) + '">' + esc(p) + '</span>'; }).join(', ') + ' &middot; ' : '') +
    '<a href="https://eldamo.org/content/words/word-' + w.i + '.html" target="_blank" rel="noopener">Eldamo entry</a>', 'src' + (h ? ' sep' : ''));
  return '<div class="lx-d">' + h + '</div>';
}
function row(w) {
  var open = st.open[w.x];
  var strong = w.u ? w.u.slice(0, Math.min(w.k, 4)).map(function (n) { return esc(U[n][1]); }) : [];
  return '<div class="lx' + (open ? ' open' : '') + '" data-i="' + w.x + '" id="w-' + w.i + '">' +
    '<div class="lx-f">' + (w.m ? '<span class="mk" title="Eldamo mark">' + esc(w.m) + '</span>' : '') + esc(w.v) + '</div>' +
    '<div class="lx-g">' + (w.p ? '<span class="sp">' + esc(SP[w.p] || w.p) + '</span>' : '') + esc(w.g || '') + '</div>' +
    '<div class="lx-m">' + (w.n ? w.n + ' in game' : '') + (st.scope === 'ago' && !st.q ? '' : '<span class="lc p-' + L[w.l][1] + '">' + esc(L[w.l][0]) + '</span>') + '</div>' +
    (st.scope === 'ago' && !st.q && w.n ? '<div class="lx-u">' + (strong.length ? strong.join(', ') + (w.k > 4 ? '\u2026' : '') : 'mentioned in ' + w.n + (w.n > 1 ? ' texts' : ' text')) + '</div>' : '') +
    '</div>' + (open ? detail(w) : '');
}
function pool() {
  return W.filter(function (w) {
    if (st.scope === 'ago' && !w.n) return false;
    if (st.lang && w.l !== st.lang) return false;
    if (!st.early && !st.lang && L[w.l][1] !== 'late' && !(st.scope === 'ago' && w.n)) return false;
    return true;
  });
}
function render() {
  var list = pool(), html = '', q = fold(st.q.trim());
  var $c = document.getElementById('count');
  if (q) {
    var re = new RegExp('(^|[^a-z])' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z])');
    var hits = [];
    list.forEach(function (w) {
      // exact form, form prefix, a sense that IS the English word (mellon = friend), the word inside a sense (Elf-friend), substrings
      var s = w.F === q ? 0 : w.F.indexOf(q) === 0 ? 1 : w.Z.indexOf(q) >= 0 ? 2 : re.test(w.G) ? 3 : w.F.indexOf(q) > 0 ? 4 : w.G.indexOf(q) >= 0 ? 5 : -1;
      if (s >= 0) hits.push([s, w]);
    });
    hits.sort(function (a, b) { return a[0] - b[0] || rank(a[1]) - rank(b[1]) || (b[1].n || 0) - (a[1].n || 0) || a[1].v.length - b[1].v.length; });
    $c.textContent = hits.length + (hits.length === 1 ? ' word matches' : ' words match') + ' \u201c' + st.q.trim() + '\u201d';
    html = hits.slice(0, st.limit).map(function (h) { return row(h[1]); }).join('');
    if (hits.length > st.limit) html += '<button class="lx-more" data-more="1">Show ' + Math.min(150, hits.length - st.limit) + ' more</button>';
    if (!hits.length) html = '<div class="lx-empty">No words match. ' + (st.scope === 'ago' ? 'Try <b>All words</b>.' : 'Try the earlier conceptions.') + '</div>';
  } else if (st.scope === 'ago') {
    var by = {};
    list.forEach(function (w) { (by[w.l] = by[w.l] || []).push(w); });
    $c.textContent = list.length + ' words from the game, by language \u2014 most used first';
    LORDER.forEach(function (l) {
      var ws = by[l]; if (!ws) return;
      ws.sort(function (a, b) { return b.n - a.n || b.k - a.k || a.v.localeCompare(b.v); });
      html += '<div class="lx-lang">' + esc(L[l][0]) + '<span>' + ws.length + ' words' + (L[l][1] !== 'late' ? ' &middot; ' + L[l][1] + ' period' : '') + '</span></div>' + ws.map(row).join('');
    });
  } else {
    $c.textContent = list.length.toLocaleString('en') + ' words \u2014 type to search';
    html = '<div class="lx-empty">Type a word in Elvish or English to search ' + list.length.toLocaleString('en') + ' words.</div>';
  }
  document.getElementById('list').innerHTML = html;
}
function setScope(s) {
  st.scope = s;
  document.querySelectorAll('#scope button').forEach(function (b) { b.classList.toggle('active', b.dataset.s === s); });
}
function go(i) {
  var w = W[i];
  st.q = w.v; $q.value = w.v; st.limit = 150;
  if (!w.n) setScope('all');
  if (L[w.l][1] !== 'late') { st.early = true; $early.checked = true; }
  st.lang = ''; $lang.value = '';
  st.open = {}; st.open[i] = 1;
  history.replaceState(null, '', '#w-' + w.i);
  render();
  var el = document.getElementById('w-' + w.i);
  if (el) el.scrollIntoView({ block: 'center' });
}
var t;
$q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { st.q = $q.value; st.limit = 150; render(); }, 120); });
$lang.addEventListener('change', function () { st.lang = $lang.value; render(); });
$early.addEventListener('change', function () { st.early = $early.checked; render(); });
document.getElementById('scope').addEventListener('click', function (e) {
  var b = e.target.closest('button'); if (!b) return; setScope(b.dataset.s); render();
});
document.getElementById('list').addEventListener('click', function (e) {
  var a = e.target.closest('a');
  if (a) {
    var h = a.getAttribute('href') || '';
    if (h.indexOf('#w-') === 0 && byPid[h.slice(3)] !== undefined) { e.preventDefault(); go(byPid[h.slice(3)]); }
    return;
  }
  var g = e.target.closest('[data-go]');
  if (g) { go(+g.dataset.go); return; }
  if (e.target.closest('[data-more]')) { st.limit += 150; render(); return; }
  if (e.target.closest('.lx-d')) return;
  var r = e.target.closest('.lx'); if (!r) return;
  var i = +r.dataset.i;
  if (st.open[i]) { delete st.open[i]; history.replaceState(null, '', location.pathname + location.search); }
  else { st.open[i] = 1; history.replaceState(null, '', '#w-' + W[i].i); }
  render();
});
function fromHash() {
  var m = location.hash.match(/^#w-(\d+)/);
  if (m && byPid[m[1]] !== undefined) go(byPid[m[1]]);
}
render();
if (location.hash) { history.scrollRestoration = 'manual'; fromHash(); }
window.addEventListener('hashchange', fromHash);
})();
'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--eldamo', default='E:/Elvish-Dict/eldamo-data.xml')
    a = ap.parse_args()
    data, n_used = build(a.eldamo)
    ver_eld = ET.parse(a.eldamo).getroot().get('version')
    js = ('// Generated by build-lexicon.py from Eldamo %s (Paul Strack, CC BY 4.0, eldamo.org).\nwindow.LEX = ' % ver_eld +
          json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    open(os.path.join(HERE, 'lexicon.js'), 'w', encoding='utf-8', newline='\n').write(js)
    ver = hashlib.sha1(js.encode('utf-8')).hexdigest()[:10]
    css_ver = hashlib.sha1(open(os.path.join(HERE, 'site.css'), 'rb').read()).hexdigest()[:10]  # as build.js does
    page = re.sub(r'site\.css\?v=\w+', 'site.css?v=' + css_ver, write_page(len(data['W']), n_used, ver, ver_eld))
    open(os.path.join(HERE, 'lexicon.html'), 'w', encoding='utf-8', newline='\n').write(page)
    for f in sorted(os.listdir(HERE)):
        if f.endswith('.html') and f != 'lexicon.html':
            p = os.path.join(HERE, f)
            s = open(p, encoding='utf-8', newline='').read()
            s2 = re.sub(r'site\.css\?v=\w+', 'site.css?v=' + css_ver, patch_rail(s))
            if s2 != s:
                open(p, 'w', encoding='utf-8', newline='').write(s2)
    print('%d words, %d used in the game; lexicon.js %d KB' % (len(data['W']), n_used, len(js.encode('utf-8')) // 1024))


def _check():
    assert fold('Ñoldor') == 'noldor' and fold('Dúnedain') == 'dunedain'
    assert 'Minas Tirith' in candidates('The walls of Minas Tirith stood.', False)
    assert 'Gwaith-i-Mírdain' in candidates('Gwaith-i-Mírdain', True)
    p = patch_rail('<nav><a href="mechanics.html" class="active">x Mechanics</a><a href="changes.html">C</a></nav>')
    assert p.count('lexicon.html') == 1 and patch_rail(p) == p


if __name__ == '__main__':
    _check()
    main()
