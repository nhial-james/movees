"""Regenerate data/reviews.json from the editorial pages in review/ and genre/.

Run from the project root after adding or editing a review page:
    python tools/build_reviews.py

Card images, ratings and blurbs come from reviews.html; genres come from the
genre/*.html listings. The JSON file is what the site reads at runtime, so it
can also be edited by hand.
"""
import glob, html, json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def read(*p):
    with open(os.path.join(ROOT, *p), encoding='utf8') as f:
        return f.read()

def text(fragment):
    return html.unescape(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', fragment))).strip()

cards = {}
for m in re.finditer(r'<div class="reviews-blog-list-item">.*?</div></div></div></div>', read('reviews.html'), flags=re.S):
    b = m.group(0)
    href = re.search(r'href="review/([^"]+)\.html"', b)
    if not href:
        continue
    img = re.search(r'<img alt="" loading="lazy" src="([^"]+)"', b)
    rate = re.search(r'star-review-text">([\d.]+)<', b)
    desc = re.search(r'text-size-regular">(.*?)</div>', b, flags=re.S)
    cards[href.group(1)] = {
        'image': img.group(1) if img else '',
        'rating': float(rate.group(1)) if rate else None,
        'blurb': text(desc.group(1)) if desc else '',
    }

genres = {}
for g in glob.glob(os.path.join(ROOT, 'genre', '*.html')):
    name = os.path.basename(g)[:-5]
    for slug in set(re.findall(r'href="\.\./review/([^"]+)\.html"', read('genre', os.path.basename(g)))):
        genres.setdefault(slug, []).append(name)

items = []
for f in sorted(glob.glob(os.path.join(ROOT, 'review', '*.html'))):
    slug = os.path.basename(f)[:-5]
    t = read('review', slug + '.html')
    c = cards.get(slug, {})
    h1 = re.search(r'<h1[^>]*>(.*?)</h1>', t, flags=re.S)
    lead = re.search(r'class="text-rich-text w-richtext">.*?<p>(.*?)</p>', t, flags=re.S)
    hero = re.search(r'<img loading="lazy" src="\.\./(images/[^"]+)"[^>]*class="layout-lightbox-image"', t)
    rate = re.search(r'star-review-text">([\d.]+)<', t)
    overview = text(lead.group(1)) if lead else ''
    items.append({
        'key': 'review-' + slug,
        'type': 'review',
        'id': slug,
        'title': text(h1.group(1)) if h1 else slug,
        'poster': c.get('image') or (hero.group(1) if hero else ''),
        'overview': c.get('blurb') or overview,
        'genres': sorted(g.replace('-', ' ').title().replace('Sci Fi', 'Sci-fi') for g in genres.get(slug, [])),
        'rating': c.get('rating') if c.get('rating') is not None else (float(rate.group(1)) if rate else None),
        'url': 'review/%s.html' % slug,
    })

os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
with open(os.path.join(ROOT, 'data', 'reviews.json'), 'w', encoding='utf8') as f:
    json.dump(items, f, indent=2, ensure_ascii=False)
    f.write('\n')
print('wrote data/reviews.json with %d reviews' % len(items))
