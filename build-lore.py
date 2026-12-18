#!/usr/bin/env python3
"""Build lore.js: a short Tolkien Gateway summary and an Eldamo name etymology
for every faction, settlement, province and named character on the site.

Names come from the published factions.html / regions.html, so this runs
without the game files. Sources (not in the repo):
  - Eldamo XML           https://eldamo.org            (Paul Strack, CC BY 4.0)
  - Tolkien Gateway dump https://tolkiengateway.net    (CC BY-SA 4.0), .xml.zst, needs `zstd` on PATH

usage: py -3 build-lore.py [--eldamo E:/Elvish-Dict/eldamo-data.xml] [--tg E:/Tolkien-Gateway/<dump>.xml.zst]
"""
import argparse, glob, hashlib, html, json, os, re, subprocess, sys, unicodedata
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))

# Site name -> Tolkien Gateway title, where the plain name lands on the wrong page.
TG_ALIAS = {
    'Anduin': 'Vales of Anduin',  # the faction, not the river
    'High Elves': 'Lindon',
    'Shire (North)': 'Shire', 'Shire (South)': 'Shire', 'Shire (West)': 'Shire',
    'Haven Lands of Umbar': 'Umbar',
    'Forests of Ithilien': 'Ithilien',  # plain name is a film scene
    'Hidden Valley': 'Rivendell',  # plain name is a soundtrack track
    'Brethil': None,  # the mod's Lebennin village, not the First Age forest
}
# Character name (factions.html starting heroes, characters.html named heroes) -> Tolkien Gateway title,
# where the plain name is ambiguous; None where the game's character is not the legendarium one of that name.
PERSON_ALIAS = {
    'Hurin': 'Húrin (Warden of the Keys)', 'Thorin': 'Thorin Stonehelm', 'Paladin': 'Paladin Took II',
    'Fastred': 'Folcred and Fastred', 'Gothmog': 'Gothmog (Lieutenant of Morgul)',
    'The Witch-king': 'Witch-king', 'Nazgula': 'Witch-king', 'Nazguld': 'Khamûl',
    'Orodreth': None, 'Magor': None, 'Nar': None, 'Ghash': None, 'Burz': None, 'Herion': None,  # other people, or a word
    'Gimilkhad': None, 'Gimilzor': None,  # Second Age Númenóreans the King's Men lords are only named after
}
PERSON_NO_ETYM = {'Dain'}  # Eldamo's 'Dain' is an unrelated word
# Titles a fallback rule can land on that are not about the place.
TG_SKIP = {'Vidugavia'}
# Eldamo languages worth showing, most authoritative first (late-period before 1930s/1910s forms).
ELD_LANGS = ['s', 'q', 'ad', 'kh', 'bs', 'roh', 'wes', 't', 'nan', 'dun', 'eas', 'n', 'mq', 'ilk', 'en', 'eq', 'g']
TG_NS = '{http://www.mediawiki.org/xml/export-0.11/}'


def fold(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn').casefold().replace('’', "'")


def site_names():
    def grab(f, n):
        s = open(os.path.join(HERE, f), encoding='utf-8').read()
        return json.JSONDecoder().raw_decode(s, s.index('const %s = ' % n) + len(n) + 9)[0]
    names = [f['name'] for f in grab('factions.html', 'FAC')]
    for r in grab('regions.html', 'REG'):
        names += [r['name'], r['prov']]
    return sorted(set(names))


def person_names():
    def grab(f, n):
        s = open(os.path.join(HERE, f), encoding='utf-8').read()
        return json.JSONDecoder().raw_decode(s, s.index('const %s = ' % n) + len(n) + 9)[0]
    names = [h['n'] for f in grab('factions.html', 'FAC') for h in f['heroes']]
    names += [h['n'] for h in grab('characters.html', 'HE') if h['kind'] == 'n']
    return sorted(set(names))


# --------------------------------------------------------------- Tolkien Gateway
def tg_pages(path):
    """title -> wikitext of the newest revision (the dump repeats pages; keep the latest timestamp)."""
    proc = subprocess.Popen(['zstd', '-dc', '--long=31', path], stdout=subprocess.PIPE)
    best = {}
    for _, el in ET.iterparse(proc.stdout, events=('end',)):
        if el.tag != TG_NS + 'page':
            continue
        if el.findtext(TG_NS + 'ns') == '0':
            title = el.findtext(TG_NS + 'title')
            for r in el.iter(TG_NS + 'revision'):
                ts = r.findtext(TG_NS + 'timestamp') or ''
                if title not in best or ts > best[title][0]:
                    best[title] = (ts, r.findtext(TG_NS + 'text') or '')
        el.clear()
    if proc.wait():
        sys.exit('zstd failed')
    return {t: v[1] for t, v in best.items()}


AGES = {'TA': 'T.A.', 'SA': 'S.A.', 'FA': 'F.A.', 'FoA': 'Fo.A.', 'YT': 'Y.T.', 'YS': 'Y.S.'}


def strip_nested(s, op, cl, keep=None):
    out, depth, start = [], 0, 0
    i = 0
    while i < len(s):
        if s.startswith(op, i):
            if depth == 0:
                out.append(s[start:i]); start = i
            depth += 1; i += len(op); continue
        if s.startswith(cl, i) and depth:
            depth -= 1; i += len(cl)
            if depth == 0:
                inner = s[start:i]
                out.append(keep(inner) if keep else '')
                start = i
            continue
        i += 1
    out.append(s[start:] if depth == 0 else '')
    return ''.join(out)


def template(t):
    m = re.match(r'\{\{\s*(TA|SA|FA|FoA|YT|YS)\s*\|\s*([^|}]*)', t)
    return '%s %s' % (AGES[m.group(1)], m.group(2).strip()) if m else ''


def link(l):
    body = l[2:-2]
    if re.match(r'\s*(File|Image|Category|Media)\s*:', body, re.I):
        return ''
    return body.split('|')[-1]


def summary(text, limit=520):
    s = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    s = re.sub(r'<ref[^>]*/>|<ref[^>]*>.*?</ref>', '', s, flags=re.S)
    s = strip_nested(s, '{{', '}}', template)
    s = strip_nested(s, '[[', ']]', link)
    s = re.split(r'^=+[^=]', s, maxsplit=1, flags=re.M)[0]  # lead section only
    s = re.sub(r"'{2,}", '', s)
    s = re.sub(r'\[https?://\S+\s([^\]]*)\]', r'\1', s)
    s = html.unescape(re.sub(r'<[^>]+>', '', s))
    paras = [re.sub(r'\s+', ' ', p).strip() for p in s.split('\n\n')]
    paras = [p for p in paras if len(p) > 25 and not p.startswith(('|', '{', '}', '*', ':', '__'))]
    out = ''
    for p in paras:
        if out and len(out) + len(p) > limit:
            break
        out = (out + ' ' + p).strip()
    if len(out) > limit:  # one long paragraph: cut at the last sentence end that fits
        cut = max(out.rfind('. ', 0, limit), out.rfind('." ', 0, limit))
        out = out[:cut + 1] if cut > 120 else out[:limit].rsplit(' ', 1)[0] + '…'
    out = re.sub(r'\s*\[\s*\]|\bpron\.\s*', '', out)  # emptied pronunciation templates
    out = re.sub(r'\s*\((?:[A-Z]|pro\w*nounced)?[\s,;]*\)', '', out)  # "(S, )", "(prounounced )"
    return out.replace(' ,', ',').replace('( ', '(').replace(' )', ')').strip()


def tg_lookup(pages, name):
    if name in TG_ALIAS and TG_ALIAS[name] is None:
        return None
    lower = {t.casefold(): t for t in pages}
    tries = [TG_ALIAS.get(name, name), name]
    bare = re.sub(r'\s*\(.*?\)', '', name)
    tries += [bare, 'The ' + bare]
    tries += [re.sub(r'^(Western|Eastern|Northern|Southern|Upper|Lower|Middle|Central|West|East)\s+', '', bare),
              re.sub(r'\s+(Proper|Foothills|Lowlands|Uplands|Border|Fields)$', '', bare),
              re.sub(r'^(Isle|Mountains|Plains|Forests?) of (the )?', '', bare)]
    find = lambda t: t if t in pages else lower.get(t.casefold())  # exact first: Witch-King redirects to Witch-king
    for t in tries:
        title = find(t)
        for _ in range(3):  # follow redirects
            if title is None:
                break
            m = re.match(r'\s*#redirect\s*\[\[([^\]|#]+)', pages[title], re.I)
            if not m:
                break
            title = find(m.group(1).strip())
        if title and not re.match(r'\s*#redirect', pages[title], re.I) and title not in TG_SKIP and not re.search(r'\{\{\s*disambig(uation)?\s*[|}]', pages[title], re.I):
            s = summary(pages[title])
            if s:
                return {'t': title, 's': s}
    return None


# --------------------------------------------------------------- Eldamo
def eldamo(path):
    root = ET.parse(path).getroot()
    lang_name = {l.get('id'): l.get('name') for l in root.iter('language')}
    by_name, by_lv = {}, {}
    for w in root.iter('word'):
        l, v = w.get('l'), w.get('v') or ''
        if l not in ELD_LANGS or '!' in (w.get('mark') or ''):
            continue
        by_lv.setdefault((l, v), w)
        by_name.setdefault(fold(v), []).append(w)
    return lang_name, by_name, by_lv


def etymology(eld, name):
    lang_name, by_name, by_lv = eld
    # proper names only: a lowercase common word that happens to match (Lest = 'girdle') is a false friend
    ws = [w for w in by_name.get(fold(name), []) if w.get('gloss') and w.get('v')[:1].isupper() and 'unglossed' not in w.get('gloss')]
    ws.sort(key=lambda w: ELD_LANGS.index(w.get('l')))
    out = []
    for w in ws:
        if any(o[0] == lang_name[w.get('l')] for o in out):
            continue
        parts = []
        for e in w.findall('element'):
            ew = by_lv.get((e.get('l') or w.get('l'), e.get('v')))
            g = ew.get('gloss') if ew is not None else None
            parts.append(e.get('v') + (' “%s”' % g if g else ''))
        out.append([lang_name[w.get('l')], w.get('v'), w.get('gloss'), ' + '.join(parts), int(w.get('page-id'))])
        if len(out) == 1:  # the best (latest-period) form; older conceptions mostly repeat it
            break
    return out


# Rendered by factions.html and regions.html (styles in site.css). Both sources require attribution.
VIEW = r'''// tgLore(name, label): the lore box for one name, or '' when there is none.
function tgLore(name, label) {
  var e = window.LORE[name];
  if (!e) return '';
  var h = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var out = '<div class="tglore">' + (label ? '<div class="tgl-h">' + h(label) + '</div>' : '');
  (e.e || []).forEach(function (x) {
    out += '<p class="tgl-et"><span class="tgl-lang">' + h(x[0]) + '</span> <a class="tgl-w" href="lexicon.html#w-' + x[4] + '" title="Open in the Lexicon"><i>' + h(x[1]) + '</i></a> \u201c' + h(x[2]) + '\u201d' +
      (x[3] ? ' <span class="tgl-parts">' + h(x[3]) + '</span>' : '') + '</p>';
  });
  if (e.s) out += '<p>' + h(e.s) + '</p>';
  var src = [];
  if (e.t) src.push('<a href="https://tolkiengateway.net/wiki/' + encodeURIComponent(e.t.replace(/ /g, '_')) +
    '" target="_blank" rel="noopener">Tolkien Gateway: ' + h(e.t) + '</a> (CC BY-SA 4.0)');
  if (e.e) src.push('name from <a href="https://eldamo.org" target="_blank" rel="noopener">Eldamo</a> (CC BY 4.0)');
  return out + '<p class="tgl-src">' + src.join(' &middot; ') + '</p></div>';
}
'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--eldamo', default='E:/Elvish-Dict/eldamo-data.xml')
    ap.add_argument('--tg', default=(glob.glob('E:/Tolkien-Gateway/*.xml.zst') or [''])[0])
    a = ap.parse_args()
    names = site_names()
    eld = eldamo(a.eldamo)
    pages = tg_pages(a.tg)
    lore, n_tg, n_et = {}, 0, 0
    people = person_names()
    for n in names + ['@' + p for p in people]:  # characters are keyed '@Name'
        e = {}
        if n[0] == '@':
            alias = PERSON_ALIAS.get(n[1:], n[1:].replace('_', ' '))
            if alias is None:
                continue
            tg = tg_lookup(pages, alias)
        else:
            tg = tg_lookup(pages, n)
        if tg:
            e.update(tg); n_tg += 1
        et = None if n[1:] in PERSON_NO_ETYM else etymology(eld, re.sub(r'\s*\(.*?\)', '', n.lstrip('@')))
        if et:
            e['e'] = et; n_et += 1
        if e and n[0] == '@':  # the box's heading: the legendarium spelling (Théoden, Dáin Ironfoot) where it is the same person
            t = e.get('t', '')
            e['n'] = re.sub(r'\s*\(.*?\)', '', t) if t and (n[1:] in PERSON_ALIAS or fold(t).startswith(fold(n[1:]))) else n[1:].replace('_', ' ')
        if e:
            lore[n] = e
    with open(os.path.join(HERE, 'lore.js'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('// Generated by build-lore.py. Summaries: Tolkien Gateway (CC BY-SA 4.0); etymologies: Eldamo (CC BY 4.0).\n')
        f.write('window.LORE = ' + json.dumps(lore, ensure_ascii=False, separators=(',', ':')) + ';\n')
        f.write(VIEW)
    ver = hashlib.sha1(open(os.path.join(HERE, 'lore.js'), 'rb').read()).hexdigest()[:10]
    for page in ('factions.html', 'regions.html', 'characters.html'):  # cache-bust like site.css
        p = os.path.join(HERE, page)
        s = open(p, encoding='utf-8', newline='').read()
        open(p, 'w', encoding='utf-8', newline='').write(re.sub(r'src="lore\.js(\?v=\w+)?"', 'src="lore.js?v=%s"' % ver, s))
    print('%d names, %d characters: %d Tolkien Gateway summaries, %d etymologies' % (len(names), len(people), n_tg, n_et))


def _check():
    assert summary("{{infobox x\n|a=b}}\n'''Imrahil''' was a [[Prince of Dol Amroth|prince]] from {{TA|2955}}.<ref>x</ref> He lived long enough.\n==History==\nmore") == \
        'Imrahil was a prince from T.A. 2955. He lived long enough.'
    assert fold('Lothlórien') == 'lothlorien'


if __name__ == '__main__':
    _check()
    main()
