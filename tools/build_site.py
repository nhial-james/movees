"""Generate the Movees application pages and wire shared navigation/scripts.

Run from anywhere:  python tools/build_site.py

Idempotent: it strips what it added earlier (marked with <!--movees-...--> comments)
and re-adds it, so it is safe to run after editing the templates below or after
adding a new page. Editorial review pages are never rewritten except for the
shared nav/footer/script snippets.
"""
import glob, html as htmllib, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def read(p):
    with open(os.path.join(ROOT, p), encoding='utf8') as f:
        return f.read()

def write(p, s):
    with open(os.path.join(ROOT, p), 'w', encoding='utf8') as f:
        f.write(s)

MARK = re.compile(r'<!--movees-(nav|scripts|legal|home)-->.*?<!--/movees-\1-->', re.S)
OLD_SCRIPTS = re.compile(r'<script src="(?:\.\./)?js/(?:catalog|movees-app)\.js"></script>')
OLD_NAV = re.compile(r'<a href="(?:\.\./)?(?:search|browse|watchlist|history)\.html"[^>]*data-movees-nav[^>]*>.*?</a>', re.S)

def strip(t):
    t = MARK.sub('', t)
    t = OLD_SCRIPTS.sub('', t)
    return OLD_NAV.sub('', t)

SKIP_DIRS = ('tests', 'dist', 'node_modules', 'deploy')
def site_pages():
    return [f for f in glob.glob(os.path.join(ROOT, '**', '*.html'), recursive=True)
            if os.path.relpath(f, ROOT).split(os.sep)[0] not in SKIP_DIRS]

pages_files = site_pages()
for f in pages_files:
    rel = os.path.relpath(f, ROOT)
    t = read(rel)
    s = strip(t)
    if s != t:
        write(rel, s)

# ---- page shells (taken from the existing template pages) -------------------------
reviews = read('reviews.html')
HEAD = reviews[:reviews.index('<div class="reviews-header-section">')]
HEAD = HEAD.replace('aria-current="page" class="navbar-link w-nav-link w--current"', 'class="navbar-link w-nav-link"')
TAIL = reviews[reviews.index('<section class="section-cta">'):]

def page(filename, title, body, desc=''):
    head = re.sub(r'<title>.*?</title>', lambda _: '<title>%s – Movees</title>' % htmllib.escape(title), HEAD, count=1)
    if desc:
        head = re.sub(r'<meta content="[^"]*" name="description"/>', '', head)
        head = head.replace('</title>', '</title><meta content="%s" name="description"/>' % htmllib.escape(desc, quote=True), 1)
    write(filename, head + body + TAIL)

def header(title, blurb):
    return ('<header class="page-header"><div class="padding-global"><div class="container-large"><div class="padding-top padding-xxhuge">'
            '<div class="max-width-large"><div class="margin-bottom margin-small"><h1>%s</h1></div>'
            '<p class="text-size-medium">%s</p></div></div></div></div></header>') % (title, blurb)

def wrap(inner):
    return ('<section class="section-reviews-blog-list"><div class="padding-global"><div class="container-large">'
            '<div class="padding-vertical padding-small"><div class="divider-horizontal"></div>%s</div></div></div></section>') % inner

GRID = 'style="display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));grid-column-gap:1rem;grid-row-gap:1rem"'

def sel(label, key, options, extra=''):
    opts = ''.join('<option value="%s">%s</option>' % o for o in options)
    return ('<div class="form-field-wrapper"><label for="f-%s" class="form-label">%s</label>'
            '<select id="f-%s" data-f="%s" class="form-input w-select"%s>%s</select></div>') % (key, label, key, key, extra, opts)

TYPE_OPTS = [('all', 'Everything'), ('review', 'Reviews'), ('movie', 'Movies'), ('tv', 'TV shows'), ('anime', 'Anime'), ('manga', 'Manga')]
RATING_OPTS = [('', 'Any rating'), ('5', '5+'), ('6', '6+'), ('7', '7+'), ('8', '8+'), ('9', '9+')]

YEAR_FIELD = ('<div class="form-field-wrapper"><label for="f-year" class="form-label">Release year</label>'
              '<input class="form-input w-input" id="f-year" data-f="year" type="number" min="1880" max="2100" inputmode="numeric" placeholder="e.g. 2019"/></div>')

def explorer(mode, lock='', placeholder='Search by title, genre or keyword'):
    form = ('<form data-movees-form class="form" role="search" action="#"><div %s>'
            '<div class="form-field-wrapper"><label for="f-q" class="form-label">Search</label>'
            '<input class="form-input w-input" id="f-q" data-f="q" type="search" maxlength="100" placeholder="%s" autocomplete="off"/></div>'
            '%s%s%s%s</div><div class="margin-top margin-small"><input type="submit" value="Search" class="button w-button"/></div></form>') % (
        GRID, placeholder, sel('Type', 'type', TYPE_OPTS), sel('Genre', 'genre', [('', 'All genres')]),
        sel('Minimum rating', 'rating', RATING_OPTS), sel('Sort by', 'sort', [('', '')]) + YEAR_FIELD +
        sel('Network', 'network', [('', 'Any network')]) + sel('Status', 'status', [('', 'Any status')]))
    inner = (form + '<div class="margin-top margin-small"><div class="heading-style-h6" data-movees-count aria-live="polite"></div></div>'
             '<div class="margin-top margin-small" data-movees-results></div><div class="margin-top margin-small" data-movees-more></div>')
    attrs = 'data-movees-explorer="%s"' % mode + (' data-movees-lock="%s"' % lock if lock else '')
    return '<div %s>%s</div>' % (attrs, inner)

pages = [
    ('search.html', 'Search', 'Search editorial reviews, movies, TV shows, anime and manga in one place.',
     explorer('search')),
    ('browse.html', 'Browse', 'Filter by type, genre and minimum rating, then sort the results.',
     explorer('browse')),
    ('movies.html', 'Movies', 'Discover movies by genre, rating and release date. Metadata from TMDB.',
     explorer('browse', 'movie', 'Search movies')),
    ('tv.html', 'TV shows', 'Discover TV series by genre, rating and first air date. Metadata from TMDB.',
     explorer('browse', 'tv', 'Search TV shows')),
    ('anime.html', 'Anime', 'Discover anime with genres, scores, formats and episode counts. Metadata from AniList.',
     explorer('browse', 'anime', 'Search anime')),
    ('manga.html', 'Manga', 'Discover manga with genres, scores and chapter counts. Metadata from AniList.',
     explorer('browse', 'manga', 'Search manga')),
]
for fn, title, blurb, inner in pages:
    page(fn, title, header(title, blurb) + wrap(inner), blurb)

type_filter = '<div ' + GRID + '>' + sel('Show', 'type', [('', 'All types')] + TYPE_OPTS[1:]) + '</div>'
lib_body = lambda kind, extra: wrap('<div data-movees-library="%s">%s<div class="margin-top margin-small"><div class="heading-style-h6" data-movees-count aria-live="polite"></div></div>%s<div class="margin-top margin-small" data-movees-results></div></div>' % (kind, type_filter, extra))
page('watchlist.html', 'Watchlist', header('Watchlist', 'Titles you saved, across reviews, movies, TV, anime and manga. Stored in this browser only.') + lib_body('watchlist', ''))
page('history.html', 'History', header('History', 'Titles you opened recently. Stored in this browser only.') +
     lib_body('history', '<div class="margin-top margin-small" data-movees-continue hidden></div><div class="margin-top margin-small"><a href="#" class="button is-link w-inline-block" data-movees-clear><div class="text-color-gold">Clear history</div></a></div>'))

page('title.html', 'Title details', '<div data-movees-detail></div>', 'Details for a movie, TV show, anime or manga.')
page('watch.html', 'Watch', '<div data-movees-watch></div>', 'Watch a movie or TV episode from the sources available for it.')
page('admin.html', 'Streaming administration', header('Streaming administration', 'Enable, order and configure streaming providers. Needs the server admin token.') + wrap('<div data-movees-admin></div>'), 'Provider administration for Movees.')

page('live.html', 'Live', header('Live', 'Live events and channels from a provider you are licensed to display.') +
     wrap('<div data-movees-live><div ' + GRID + '>' + sel('Category', 'category', [('', 'All categories')]) +
          '</div><div class="margin-top margin-small" data-movees-results></div></div>'))

page('person.html', 'Person', '<div data-movees-person></div>', 'Profile and known work of an actor, director or other film and TV professional.')

page('schedule.html', 'TV schedule', header('TV schedule', 'What airs on a given day, from TVmaze: broadcast by country, or web and streaming premieres.') +
     wrap('<div data-movees-schedule><form data-movees-form class="form" action="#"><div ' + GRID + '>'
          '<div class="form-field-wrapper"><label for="f-date" class="form-label">Date</label><input class="form-input w-input" id="f-date" data-f="date" type="date"/></div>'
          + sel('Source', 'kind', [('country', 'Broadcast TV by country'), ('web', 'Web and streaming')]) + sel('Country', 'country', [('US', 'United States')]) +
          '</div></form><div class="margin-top margin-small"><div class="heading-style-h6" data-movees-count aria-live="polite"></div></div>'
          '<div class="margin-top margin-small" data-movees-results></div><div class="margin-top margin-small" data-movees-more></div>'
          '<p class="text-size-small margin-top margin-small">Schedule data from <a href="https://www.tvmaze.com" target="_blank" rel="noopener noreferrer">TVmaze</a> (CC BY-SA). Times can change.</p></div>') +
     wrap('<div data-movees-tvsearch><form data-movees-form class="form" role="search" action="#"><div ' + GRID + '>'
          '<div class="form-field-wrapper"><label for="f-tvq" class="form-label">Find a TV show or person (TVmaze)</label>'
          '<input class="form-input w-input" id="f-tvq" data-f="tvq" type="search" maxlength="100" placeholder="e.g. breaking bad" autocomplete="off"/></div></div>'
          '<div class="margin-top margin-small"><input type="submit" value="Search TVmaze" class="button w-button"/></div></form>'
          '<div class="margin-top margin-small" data-movees-results></div></div>'),
     'Daily TV schedule by country and for web and streaming premieres, from TVmaze.')

page('show.html', 'TV show', '<div data-movees-tvshow></div>', 'TV show details, cast and episodes from TVmaze.')

page('community.html', 'Community', header('Community', 'Recent movie and TV discussion from Reddit. Posts are written by Reddit users, not by Movees, and are not verified.') +
     wrap('<div data-movees-community><form data-movees-form class="form" role="search" action="#"><div ' + GRID + '>'
          '<div class="form-field-wrapper"><label for="f-q" class="form-label">Search discussion</label><input class="form-input w-input" id="f-q" data-f="q" type="search" maxlength="100" placeholder="Search recent posts" autocomplete="off"/></div>'
          + sel('Community', 'sub', []) + '</div><div class="margin-top margin-small"><input type="submit" value="Search" class="button w-button"/></div></form>'
          '<div class="margin-top margin-small"><div class="heading-style-h6" data-movees-count aria-live="polite"></div></div>'
          '<div class="margin-top margin-small" data-movees-results></div>'
          '<p class="text-size-small margin-top margin-small">Community content from Reddit. Opinions and claims in posts may be wrong. Needs the Movees server to be connected.</p></div>'),
     'Recent movie and TV community discussion from Reddit.')

page('music.html', 'Music', header('Music', 'Soundtrack albums, tracks and playlists from Spotify search. These are search matches for film and TV music, not charts or confirmed official releases.') +
     wrap('<div data-movees-music><div data-movees-results></div>'
          '<p class="text-size-small margin-top margin-small">Music data from <a href="https://developer.spotify.com" target="_blank" rel="noopener noreferrer">Spotify</a>. Previews exist only for some tracks. Needs the Movees server with Spotify connected.</p></div>'),
     'Film and TV soundtrack albums, tracks and playlists from Spotify.')

page('videos.html', 'Trailers', header('Trailers', 'Trailers for this week’s trending movies, listed by TMDB and played from YouTube only when you press play.') +
     wrap('<div data-movees-videos><div data-movees-results></div><div class="margin-top margin-small" data-movees-more></div></div>'),
     'Trailers for this week’s trending movies.')

page('people.html', 'People', header('People', 'Actors, directors and other film and TV professionals trending this week on TMDB.') +
     wrap('<div data-movees-people><div class="margin-top margin-small"><div class="heading-style-h6" data-movees-count aria-live="polite"></div></div>'
          '<div class="margin-top margin-small" data-movees-results></div><div class="margin-top margin-small" data-movees-more></div></div>'),
     'People trending this week on TMDB.')

# ---- legal page, built on the privacy-policy layout ---------------------------------
pp = read('privacy-policy.html')
a = pp.index('<header class="page-header">')
b = pp.index('<footer')
legal_text = '''
<p><strong>About Movees</strong></p>
<p>Movees is a content-discovery site. It publishes editorial reviews and lets you search and browse movie, TV, anime and manga records supplied by third-party metadata services. Movees does not host, store, upload or stream video, audio or manga pages.</p>
<p><strong>Editorial reviews</strong></p>
<p>Reviews under “Reviews” are published by the site owner and are kept separate from metadata records. Review text that still reads as placeholder text comes from the site template and has not been replaced yet.</p>
<p><strong>Metadata sources</strong></p>
<ul role="list">
<li>Movies and TV shows: This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming, rental and purchase listings are provided by JustWatch through TMDB.</li>
<li>Anime and manga: data from <a href="https://anilist.co" target="_blank" rel="noopener noreferrer">AniList</a>, including its lists of external and official links.</li>
<li>Ratings, awards and box office (optional): <a href="https://www.omdbapi.com" target="_blank" rel="noopener noreferrer">OMDb</a> and the sources it names (IMDb, Rotten Tomatoes, Metacritic). Shown only when OMDb returns them.</li>
<li>Soundtrack and music search (optional): <a href="https://developer.spotify.com" target="_blank" rel="noopener noreferrer">Spotify</a>. Results are search matches, not confirmed official soundtracks.</li>
<li>TV schedules and episode lists: <a href="https://www.tvmaze.com" target="_blank" rel="noopener noreferrer">TVmaze</a> (CC BY-SA).</li>
<li>Community discussion (optional): <a href="https://www.reddit.com" target="_blank" rel="noopener noreferrer">Reddit</a>. Posts are written by Reddit users, are not written or verified by Movees, and may be wrong.</li>
<li>Trailers: videos listed by TMDB and AniList and played from YouTube only after you press play.</li>
<li>User reviews (optional): written by TMDB community members, separate from Movees' editorial reviews.</li>
</ul>
<p>Metadata can be incomplete, delayed or wrong. Titles flagged as adult by AniList are excluded.</p>
<p><strong>Where to watch or read</strong></p>
<p>Provider information is a listing, not a promise. A listed service may not carry the title in your country, may require a subscription or payment, or may have removed the title since the listing was made. Movees shows official links as supplied by TMDB and AniList and does not verify them. Movees does not link to or embed unauthorised streaming or reading sites. If the site owner has switched on in-page playback servers, the player is supplied by a third party, the owner states the rights basis next to it, and availability is not guaranteed; by default none is enabled.</p>
<p><strong>Live content</strong></p>
<p>The Live page shows events only when the site owner has connected a feed they are licensed to display. If none is connected, the page says so and lists nothing.</p>
<p><strong>Your data</strong></p>
<p>Your watchlist and history are stored in your browser (localStorage) on this device. They are not sent to Movees. When you load anime or manga pages, your browser contacts AniList directly, and posters and artwork are loaded from the image servers of TMDB and AniList, which means those services can see your IP address under their own privacy terms. Movie, TV, ratings, music and community data is requested through this site's own server when one is configured (so no secret keys reach your browser), otherwise directly from TMDB. TVmaze is contacted directly. Trailers, if you press play, load from YouTube, and music previews from Spotify's servers; those services can then see your IP address. See the <a href="privacy-policy.html">Privacy Policy</a> and <a href="cookies-policy.html">Cookies Policy</a>.</p>
<p><strong>Copyright and contact</strong></p>
<p>If you believe something on this site infringes your rights, or you want to report an incorrect link, please use the <a href="contact.html">contact page</a>. This page describes how the site works; it is not legal advice, and the site owner should review it against the laws that apply to them.</p>
'''
legal = ('<header class="page-header"><div class="padding-global"><div class="container-large"><div class="padding-top padding-xxhuge">'
         '<div class="max-width-large"><div class="margin-bottom margin-small"><h1>Legal &amp; information</h1></div>'
         '<p class="text-size-medium">How Movees works, where its data comes from and what it does not do.</p></div></div></div></div></header>'
         '<header class="section-content"><div class="padding-global"><div class="container-large"><div class="padding-section-large">'
         '<div class="text-rich-text w-richtext">' + legal_text + '</div></div></div></div></header></div>')
# pp[:a] ends inside main-wrapper; `legal` closes it again before the footer.
write('legal.html', pp[:a].replace('<title>Privacy Policy</title>', '<title>Legal &amp; information – Movees</title>') + legal + pp[b:])

# ---- shared snippets -------------------------------------------------------------------
NAV_ITEMS = [('movies', 'Movies'), ('tv', 'TV shows')]
DISCOVER = [('anime', 'Anime'), ('manga', 'Manga'), ('people', 'People'), ('videos', 'Trailers'), ('music', 'Music'), ('schedule', 'TV schedule'), ('community', 'Community'), ('live', 'Live')]
AFTER = [('browse', 'Browse'), ('watchlist', 'Watchlist'), ('history', 'History')]
# Footer site links: the template's demo pages (password page, 404, style guide) are left out; Search moves here from the top nav.
FOOTER_LINKS = [('index', 'Home'), ('movies', 'Movies'), ('tv', 'TV shows'), ('search', 'Search'), ('reviews', 'Reviews'), ('contact', 'Contact'), ('licences', 'Licences')]
SCRIPTS = ['js/config.js', 'js/movees/core.js', 'js/movees/api.js', 'js/movees/store.js', 'js/movees/reviews.js', 'js/movees/tmdb.js',
           'js/movees/anilist.js', 'js/movees/tvmaze.js', 'js/movees/playback.js', 'js/movees/sources.js', 'js/movees/ui.js', 'js/movees/detail.js', 'js/movees/watch.js', 'js/movees/admin.js', 'js/movees/extras.js', 'js/movees/pages.js']

def nav_html(pre, cur):
    def a(key, label, cls='navbar-link w-nav-link', current_cls=' w--current'):
        is_cur = key == cur
        return '<a href="%s%s.html" class="%s%s"%s>%s</a>' % (pre, key, cls, current_cls if is_cur else '', ' aria-current="page"' if is_cur else '', label)
    drop_items = ''.join('<div role="listitem" class="w-dyn-item">%s</div>' % a(k, l, 'navbar-link dropdown-variation w-dropdown-link') for k, l in DISCOVER)
    dropdown = ('<div data-hover="false" data-delay="0" class="dropdown w-dropdown"><div class="nav-dropdown-link w-dropdown-toggle"><div>Discover</div>'
                '<div class="margin-right margin-minus-small w-icon-dropdown-toggle"></div></div><nav class="nav-dropdown w-dropdown-list">'
                '<div class="w-dyn-list"><div role="list" class="radius-small w-dyn-items">%s</div></div></nav></div>') % drop_items
    return '<!--movees-nav-->' + ''.join(a(k, l) for k, l in NAV_ITEMS) + dropdown + ''.join(a(k, l) for k, l in AFTER) + '<!--/movees-nav-->'

for f in site_pages():
    rel = os.path.relpath(f, ROOT)
    if os.path.basename(f) == 'style-guide.html':
        pass
    t = read(rel)
    # Streaming first: the template's review-oriented top links (Reviews, review Genres dropdown) leave the main navigation.
    t = re.sub(r'<div data-hover="false" data-delay="0" class="dropdown w-dropdown"><div class="nav-dropdown-link w-dropdown-toggle"><div>Genres</div>.*?</nav></div>', '', t, flags=re.S)
    t = re.sub(r'<a href="(?:\.\./)?reviews\.html" class="navbar-link w-nav-link[^"]*"[^>]*>Reviews</a>', '', t)
    t = t.replace('MOVIE REVIEWS &amp; ARTICLES', 'MOVIES &amp; TV SHOWS')   # navbar tagline: Movees is a streaming site, not a review publication
    pre = '../' if os.path.dirname(rel) else ''
    cur = os.path.splitext(os.path.basename(rel))[0] if not pre else ''
    # navigation: Movies, TV shows, Discover, Browse, Watchlist, History. Contact lives in the footer.
    t = re.sub(r'<a href="(?:\.\./)?contact\.html"[^>]*class="navbar-link w-nav-link[^"]*"[^>]*>Contact</a>', '', t)
    anchor = '</nav><div class="navbar-menu-button'
    if anchor in t:
        t = t.replace(anchor, nav_html(pre, cur) + anchor, 1)
    # footer site links
    links = ''.join('<a href="%s%s.html" class="footer-link">%s</a>' % (pre, k, l) for k, l in FOOTER_LINKS)
    t = re.sub(r'(<div id="[^"]*" class="w-layout-grid footer-link-list">).*?(</div>)', lambda m: m.group(1) + links + m.group(2), t, count=1, flags=re.S)
    # footer: Legal link before Privacy Policy
    m = re.search(r'<a href="(?:\.\./)?privacy-policy\.html"[^>]*class="footer-legal-link[^"]*">', t)
    if m:
        t = t[:m.start()] + '<!--movees-legal--><a href="%slegal.html" class="footer-legal-link">Legal</a><!--/movees-legal-->' % pre + t[m.start():]
    # scripts: before form-handling.js, else before </body>
    tags = '<!--movees-scripts-->' + ''.join('<script src="%s%s"></script>' % (pre, s) for s in SCRIPTS) + '<!--/movees-scripts-->'
    marker = '<script src="%sjs/form-handling.js"' % pre
    if marker in t:
        t = t.replace(marker, tags + marker, 1)
    else:
        t = t.replace('</body>', tags + '</body>', 1)
    write(rel, t)

# ---- homepage: streaming first -----------------------------------------------------------
idx = read('index.html')
# One-time: the template's editorial hero ("East and West" review) and editorial review list are replaced by the streaming home.
idx = re.sub(r'<header class="section-header">.*?</header>', '', idx, count=1, flags=re.S) if 'East and West' in idx else idx
idx = re.sub(r'<section class="section-home-blog-list">.*?</section>', '', idx, count=1, flags=re.S)
def ticket(href, label):
    return ('<div class="button-wrapper"><div class="button-ticket"><img src="images/659d787f7e035e3013937810_Left%20Side%20Shape.svg" loading="lazy" alt="" class="button-ticket-ticket-end-left"/>'
            '<a href="' + href + '" class="button ticket w-inline-block"><div class="button-stroke"></div><div class="button-text">' + label + '</div><div class="button-stroke"></div></a>'
            '<img src="images/659d787439c50a315178002f_Right%20Side%20Shape.svg" loading="lazy" alt="" class="button-ticket-ticket-end-right"/></div></div>')
hero = ('<header class="section-header" data-movees-hero><div class="padding-global"><div class="hero-padding"><div class="container-large"><div class="header-content"><div class="max-width-medium">'
        '<div class="margin-bottom margin-small"><h1 class="heading-style-h1 text-color-white">Watch movies and TV shows</h1></div>'
        '<div class="max-width-small"><p class="text-size-medium text-color-white">Pick a title, choose a source, press play. Movees checks which sources can play a title before you click, and tells you plainly when none can.</p></div>'
        '<div class="margin-top margin-medium"><div class="header-button-row">' + ticket('movies.html', 'BROWSE MOVIES') + ticket('tv.html', 'BROWSE TV SHOWS') + '</div></div></div></div></div></div></div>'
        '<div class="header-background-image-wrapper"><div class="image-overlay-layer"></div><img loading="eager" src="images/65aead12660349f499ebb01b_0_1.webp" alt="" sizes="100vw" '
        'srcset="images/65aead12660349f499ebb01b_0_1-p-500.webp 500w, images/65aead12660349f499ebb01b_0_1-p-800.webp 800w, images/65aead12660349f499ebb01b_0_1.webp 1024w" class="header-background-image"/></div></header>')
home_block = ('<!--movees-home-->' + hero + '<section class="section-reviews-blog-list" data-movees-home><div class="padding-global"><div class="container-large">'
              '<div class="padding-bottom padding-huge"><div class="padding-top padding-medium">'
              '<form data-movees-form action="search.html" method="get" class="form" role="search"><div ' + GRID + '>'
              '<div class="form-field-wrapper"><label for="home-q" class="form-label">Search movies and TV shows</label>'
              '<input class="form-input w-input" id="home-q" name="q" type="search" maxlength="100" placeholder="Search titles" required=""/></div></div>'
              '<div class="margin-top margin-small"><input type="submit" value="Search" class="button w-button"/></div></form>'
              '<div class="margin-top margin-large" data-movees-rows></div></div></div></div></div></section><!--/movees-home-->')
idx = re.sub(r'<title>.*?</title>', '<title>Movees – Watch movies and TV shows</title>', idx, count=1)
idx = re.sub(r'(<meta content=")[^"]*(" name="description"/>)', r'Watch movies and TV shows. Pick a title, choose a source and press play; Movees tells you which sources can play it.', idx, count=1)
idx = idx.replace('<section class="section-cta">', home_block + '<section class="section-cta">', 1)
write('index.html', idx)
print('site built')

import runpy
runpy.run_path(os.path.join(ROOT, 'tools', 'build_legal.py'))
