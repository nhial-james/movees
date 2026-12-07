"""Write the full text of the four legal pages (Legal, Privacy, Terms, Cookies).

Run from anywhere:  python tools/build_legal.py   (build_site.py also runs it at the end)

Idempotent: it replaces the page title, the intro paragraph and the rich-text body of each page.
The text describes what the site really does (no accounts, no tracking cookies, data kept in the
visitor's browser, third-party data and players). Change OWNER / CONTACT_EMAIL / GOVERNING_LAW below,
re-run, and have a lawyer in your country review the result before relying on it.
"""
import os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EFFECTIVE = '7 December 2026'
OWNER = 'Movees'                      # legal name of the person or company that runs the site
CONTACT_EMAIL = 'contact@movees.co.ke'  # support, privacy, copyright
INFO_EMAIL = 'info@movees.co.ke'        # general enquiries
GOVERNING_LAW = 'the Republic of Kenya'

def contact():
    if CONTACT_EMAIL:
        return ('by email at <a href="mailto:%s">%s</a> (or <a href="mailto:%s">%s</a> for general enquiries), or through our <a href="contact.html">contact page</a>'
                % (CONTACT_EMAIL, CONTACT_EMAIL, INFO_EMAIL, INFO_EMAIL))
    return 'through our <a href="contact.html">contact page</a>'

def sec(n, title):
    return '<h2 class="heading-style-h5">%s. %s</h2>' % (n, title)

# ---------------------------------------------------------------------------------------------
PRIVACY = ('Privacy Policy', 'Effective date: %s. This policy explains what information Movees handles when you use this website, why, who else receives it, and the rights you have.' % EFFECTIVE, f'''
{sec(1, 'Who we are')}
<p>This website ("Movees", "we", "us") is operated by {OWNER}. We are the controller of the limited personal data described in this policy. You can reach us {contact()}.</p>
{sec(2, 'The short version')}
<ul role="list">
<li>Movees has no user accounts. We do not ask for your name, and we do not build a profile of you.</li>
<li>Your watchlist, watch history and playback progress are stored <strong>only in your own browser</strong> (localStorage). They are never sent to us.</li>
<li>We do not use advertising cookies, analytics cookies or tracking pixels, and we do not sell or share personal data for advertising.</li>
<li>Some content (posters, data, trailers, music previews, players and fonts) is loaded from third-party services, which receive your IP address when your browser contacts them.</li>
</ul>
{sec(3, 'Information we process')}
<p><strong>a) Technical data sent by your browser.</strong> When you visit any website, your browser sends your IP address, the page requested, the date and time, and your browser and device type. Our hosting provider and our own API server receive this to deliver the pages and to protect the service against abuse. Server logs are kept for a short period (normally no longer than 30 days) unless needed to investigate abuse or a security incident.</p>
<p><strong>b) Information you choose to send us.</strong> If you use the contact form or sign up to the newsletter, we receive what you type (for example your name, email address and message). The form is delivered by a third-party form service on our behalf. We use it only to reply to you or to send the newsletter you asked for. You can unsubscribe at any time using the link in each email or by contacting us.</p>
<p><strong>c) Information stored only on your device.</strong> Your watchlist, history, playback progress and site preferences are saved in your browser's localStorage. We cannot see or access this data. You can delete it at any time from the History and Watchlist pages or by clearing your browser's site data.</p>
<p>We do not knowingly collect special categories of data (such as health, religion or political opinions) and ask that you do not send them to us.</p>
{sec(4, 'Why we use it and our legal bases')}
<ul role="list">
<li><strong>Delivering and securing the website</strong> (technical data): our legitimate interest in running a working, secure website.</li>
<li><strong>Answering your messages</strong>: our legitimate interest in responding to you, or steps you ask for before entering into an agreement.</li>
<li><strong>Sending the newsletter</strong>: your consent, which you can withdraw at any time.</li>
<li><strong>Complying with the law</strong>, for example responding to valid legal requests or copyright notices: legal obligation.</li>
</ul>
{sec(5, 'Third-party services')}
<p>To show content, your browser or our server contacts the services below. Each one processes data under its own privacy policy, which we encourage you to read.</p>
<ul role="list">
<li><strong>Hosting:</strong> our website host (Netlify) serves the pages and keeps standard access logs.</li>
<li><strong>The Movie Database (TMDB):</strong> movie and TV information and images. This product uses the TMDB API but is not endorsed or certified by TMDB. Where-to-watch listings are provided by JustWatch through TMDB.</li>
<li><strong>AniList</strong> (anime and manga data), <strong>TVmaze</strong> (TV schedules), <strong>OMDb</strong> (ratings), <strong>Spotify</strong> (music search and previews), <strong>Reddit</strong> (community discussion), <strong>Wikidata</strong> and the <strong>Internet Archive</strong> (public-domain films).</li>
<li><strong>YouTube</strong>: on a title page, the trailer plays automatically and muted in the background, from YouTube's privacy-enhanced mode (youtube-nocookie.com). It is skipped if your device asks for reduced motion or data saving. Trailers in the Trailer section load only after you press play. YouTube may set its own cookies or similar storage when you play a video.</li>
<li><strong>Google Fonts</strong>: the site's typefaces may be loaded from Google's servers.</li>
<li><strong>Video providers</strong>: when a playback source is shown on the watch page, its player is supplied by that provider and loads from the provider's servers.</li>
<li><strong>Form service</strong>: delivers contact and newsletter form submissions to us.</li>
</ul>
<p>Some of these providers are located outside your country, including in the United States. Where data protection law requires it, such transfers rely on adequacy decisions, standard contractual clauses or equivalent safeguards offered by the provider.</p>
{sec(6, 'How long we keep data')}
<p>Server logs: normally up to 30 days. Contact messages: as long as needed to deal with your request and for up to 12 months afterwards. Newsletter addresses: until you unsubscribe. Data in your browser: until you delete it.</p>
{sec(7, 'Your rights')}
<p>Depending on where you live (for example under the EU and UK GDPR, the Kenya Data Protection Act 2019, the California Consumer Privacy Act, or similar laws), you may have the right to:</p>
<ul role="list">
<li>ask for access to, or a copy of, the personal data we hold about you;</li>
<li>ask us to correct or delete it;</li>
<li>object to or restrict our use of it;</li>
<li>receive it in a portable format;</li>
<li>withdraw consent at any time, without affecting earlier processing;</li>
<li>lodge a complaint with your local data protection authority.</li>
</ul>
<p>We do not sell personal information and do not "share" it for cross-context behavioural advertising. To exercise any right, contact us {contact()}. We will reply within the time the law allows (normally one month) and may need to confirm your identity first. Because we hold so little data, often the only data we have about you is what you sent us yourself.</p>
{sec(8, 'Children')}
<p>Movees is not directed at children under 13 (or the minimum age of digital consent in your country, if higher), and we do not knowingly collect their personal data. If you believe a child has sent us personal data, contact us and we will delete it.</p>
{sec(9, 'Security')}
<p>The site is served only over HTTPS. Service credentials are kept on our server and are never sent to your browser. No method of transmission or storage is completely secure, but we take reasonable measures to protect the data we handle.</p>
{sec(10, 'Changes to this policy')}
<p>We may update this policy when the site or the law changes. The effective date at the top shows when it last changed. Significant changes will be highlighted on the site.</p>
{sec(11, 'Contact')}
<p>Questions or requests about privacy: contact us {contact()}.</p>
''')

# ---------------------------------------------------------------------------------------------
TERMS = ('Terms of Service', 'Effective date: %s. These terms govern your use of the Movees website. By using the site you agree to them. If you do not agree, please do not use the site.' % EFFECTIVE, f'''
{sec(1, 'About the service')}
<p>Movees is operated by {OWNER}. It is a discovery and editorial website: it publishes our own reviews and lets you search and browse information about movies, TV shows, anime and manga supplied by third-party data services. <strong>Movees does not host, upload, store or transmit video files.</strong> Where a title can be played on the watch page, the video is delivered by a third-party provider through its own player, and only from sources that are licensed, public-domain or openly licensed, or that the site operator has enabled with a stated rights basis.</p>
{sec(2, 'Eligibility')}
<p>You must be at least 13 years old (or the minimum age required in your country) to use Movees. Some titles listed may carry age ratings; it is your responsibility, or that of a parent or guardian, to decide what is suitable.</p>
{sec(3, 'Acceptable use')}
<p>You agree not to:</p>
<ul role="list">
<li>use the site in a way that breaks any law or infringes anyone's rights, including copyright;</li>
<li>attempt to gain unauthorised access to the site, its servers or its API, or interfere with their operation (including by overloading, scraping at scale, or introducing malicious code);</li>
<li>use automated means to copy substantial parts of the site or its data, or use the site's API server for any purpose other than browsing Movees;</li>
<li>remove or obscure any copyright, trademark or attribution notice;</li>
<li>impersonate any person or misrepresent your connection with anyone.</li>
</ul>
{sec(4, 'Third-party content and links')}
<p>Titles, descriptions, images, ratings, schedules, trailers, community posts, music and where-to-watch listings come from third parties (see the <a href="legal.html">Legal</a> page). They are provided "as is"; we do not control them and do not guarantee they are accurate, complete, current or available in your country. Links to other websites and embedded players are subject to those providers' own terms and policies. A listing does not mean that a title is free or that a provider offers it in your region.</p>
{sec(5, 'Intellectual property')}
<p>The Movees name, logo, design, editorial reviews and original text are owned by {OWNER} or its licensors and are protected by copyright and trademark law. You may view and share links to pages for personal, non-commercial use. Movie and TV titles, posters, artwork, trailers and other materials belong to their respective owners and are shown for identification, information, review and commentary.</p>
{sec(6, 'Copyright complaints')}
<p>We respect the rights of copyright owners. If you believe material on, or linked from, Movees infringes your copyright, send a notice {contact()} including:</p>
<ul role="list">
<li>your name and contact details, and your authority to act for the copyright owner;</li>
<li>a description of the copyrighted work;</li>
<li>the exact page address (URL) of the material concerned;</li>
<li>a statement that you believe in good faith the use is not authorised by the owner, its agent or the law;</li>
<li>a statement that the information in your notice is accurate, and your physical or electronic signature.</li>
</ul>
<p>We will review valid notices promptly and remove or disable access to the material where appropriate, and we may disable a playback source entirely. We may forward your notice to the provider concerned.</p>
{sec(7, 'Your feedback and messages')}
<p>If you send us suggestions or feedback, you allow us to use them without any obligation to you. Do not send confidential information through the contact form.</p>
{sec(8, 'Availability and changes')}
<p>We may change, suspend or discontinue any part of the site, including sources and features, at any time and without notice. We do not guarantee that the site, any title or any source will be available at all times or without errors.</p>
{sec(9, 'Disclaimer')}
<p>To the fullest extent permitted by law, the site is provided "as is" and "as available", without warranties of any kind, express or implied, including fitness for a particular purpose, accuracy and non-infringement. Reviews are opinions of their authors.</p>
{sec(10, 'Limitation of liability')}
<p>To the fullest extent permitted by law, {OWNER} will not be liable for any indirect, incidental, special, consequential or punitive damages, or for loss of data, profits or goodwill, arising from your use of, or inability to use, the site or any third-party content or service. Movees is a free service; where liability cannot be excluded, our total liability is limited to the greater of the amount you paid us (if any) in the 12 months before the claim and USD 50. Nothing in these terms excludes liability that cannot be excluded by law, such as liability for death or personal injury caused by negligence, or for fraud, and nothing affects your statutory rights as a consumer.</p>
{sec(11, 'Indemnity')}
<p>You agree to compensate {OWNER} for claims, losses and reasonable costs arising from your breach of these terms or your misuse of the site, to the extent permitted by law.</p>
{sec(12, 'Termination')}
<p>We may restrict or block access to the site for anyone who breaches these terms or uses the site in a way that could cause harm to us, other users or third parties.</p>
{sec(13, 'Governing law')}
<p>These terms are governed by the laws of {GOVERNING_LAW}, and its courts have jurisdiction, except where the law of your country of residence gives you, as a consumer, the right to bring proceedings or rely on mandatory protections there.</p>
{sec(14, 'General')}
<p>If any part of these terms is found unenforceable, the rest remains in effect. Our failure to enforce a provision is not a waiver. These terms, together with the <a href="privacy-policy.html">Privacy Policy</a> and <a href="cookies-policy.html">Cookies Policy</a>, are the whole agreement between you and us about the site. We may update these terms; the effective date shows the latest version, and continued use after a change means you accept it.</p>
{sec(15, 'Contact')}
<p>Questions about these terms: contact us {contact()}.</p>
''')

# ---------------------------------------------------------------------------------------------
COOKIES = ('Cookies Policy', 'Effective date: %s. This policy explains how Movees uses cookies and similar technologies such as browser storage.' % EFFECTIVE, f'''
{sec(1, 'What cookies and browser storage are')}
<p>Cookies are small files a website saves in your browser. "Local storage" (localStorage) is a similar browser feature that keeps data on your device. Unlike cookies, it is not sent to the website with every request.</p>
{sec(2, 'What Movees itself uses')}
<p><strong>Movees does not set any cookies of its own</strong>, and uses no advertising, analytics or tracking cookies. We use your browser's local storage only for features you use, and only on your device:</p>
<ul role="list">
<li><strong>Watchlist</strong>: titles you saved.</li>
<li><strong>History and progress</strong>: titles and episodes you opened, so the site can offer "Continue watching".</li>
<li><strong>Preferences</strong>: settings such as your preferred playback source and whether the next episode plays automatically.</li>
</ul>
<p>These are strictly necessary to provide features you ask for, so they do not require consent under most cookie laws. The data never leaves your device and is not shared with us. You can delete it at any time from the History and Watchlist pages, or by clearing this site's data in your browser settings.</p>
{sec(3, 'Third-party cookies')}
<p>Some third-party content may set its own cookies or use similar technologies when it loads:</p>
<ul role="list">
<li><strong>YouTube</strong> trailers: the muted background trailer on title pages uses YouTube's privacy-enhanced mode, which does not set cookies until you interact with the video; other trailers load only after you press play.</li>
<li><strong>Video provider players</strong> on the watch page: loaded only when a source is shown and you open it.</li>
<li><strong>Spotify</strong> music previews: only when you play one.</li>
<li><strong>Google Fonts</strong>: does not set cookies but receives your IP address when fonts are loaded.</li>
</ul>
<p>We do not control these cookies. Please see the privacy and cookie policies of those providers. You can block third-party cookies in your browser settings; the rest of Movees will keep working.</p>
{sec(4, 'Managing cookies')}
<p>Every major browser lets you view, block and delete cookies and site data, usually under Settings &gt; Privacy. Blocking local storage for Movees will stop the watchlist, history and Continue watching features from working.</p>
{sec(5, 'Changes')}
<p>If we start using any non-essential cookies (for example analytics), we will update this policy first and ask for your consent where the law requires it.</p>
{sec(6, 'Contact')}
<p>Questions about cookies: contact us {contact()}. See also our <a href="privacy-policy.html">Privacy Policy</a>.</p>
''')

# ---------------------------------------------------------------------------------------------
LEGAL = ('Legal & information', 'Who runs Movees, how the site works, where its data comes from and what it does not do.', f'''
{sec(1, 'Operator')}
<p>Movees is operated by {OWNER}. Contact: {contact()}.</p>
{sec(2, 'What Movees is')}
<p>Movees is a content-discovery and editorial site. It publishes our own reviews and lets you search and browse records about movies, TV shows, anime and manga supplied by third-party services. <strong>Movees does not host, upload, store or stream any video, audio or manga files on its own servers.</strong></p>
{sec(3, 'Playback and where to watch')}
<p>Where-to-watch listings come from JustWatch through TMDB and are a listing, not a promise: a service may not carry a title in your country, may require payment, or may have removed it. When the watch page can play a title, the video comes from a third-party provider's own player, and only from sources that are licensed, in the public domain or openly licensed (such as films at the Internet Archive), or that the site operator has enabled with a stated rights basis. If no such source exists, the page says so and links to official services. Movees does not link to or embed sites that distribute unauthorised copies.</p>
{sec(4, 'Data sources and attribution')}
<ul role="list">
<li>Movies and TV: this product uses the TMDB API but is not endorsed or certified by TMDB.</li>
<li>Anime and manga: <a href="https://anilist.co" target="_blank" rel="noopener noreferrer">AniList</a>. Titles flagged as adult are excluded.</li>
<li>Ratings, awards and box office: <a href="https://www.omdbapi.com" target="_blank" rel="noopener noreferrer">OMDb</a> and the sources it names (IMDb, Rotten Tomatoes, Metacritic).</li>
<li>Music: <a href="https://developer.spotify.com" target="_blank" rel="noopener noreferrer">Spotify</a>. Results are search matches, not confirmed official soundtracks.</li>
<li>TV schedules and episodes: <a href="https://www.tvmaze.com" target="_blank" rel="noopener noreferrer">TVmaze</a> (CC BY-SA).</li>
<li>Community discussion: <a href="https://www.reddit.com" target="_blank" rel="noopener noreferrer">Reddit</a>. Posts are written by Reddit users, not by Movees.</li>
<li>Trailers: listed by TMDB and AniList and played from YouTube (muted in the background on title pages, or when you press play).</li>
</ul>
<p>Movie and TV titles, posters, images and trailers are the property of their respective owners and are shown for identification, information, review and commentary. Metadata can be incomplete, delayed or wrong.</p>
{sec(5, 'Reviews')}
<p>Editorial reviews are the opinions of their authors. User reviews shown from TMDB are written by TMDB community members.</p>
{sec(6, 'Copyright and takedown')}
<p>If you believe something on or linked from Movees infringes your rights, see the notice procedure in our <a href="terms-of-service.html">Terms of Service</a> (section 6) and contact us {contact()}. We act promptly on valid notices.</p>
{sec(7, 'Policies')}
<p><a href="terms-of-service.html">Terms of Service</a> · <a href="privacy-policy.html">Privacy Policy</a> · <a href="cookies-policy.html">Cookies Policy</a> · <a href="licences.html">Licences</a></p>
''')

PAGES = {'privacy-policy.html': PRIVACY, 'terms-of-service.html': TERMS, 'cookies-policy.html': COOKIES, 'legal.html': LEGAL}

for name, (title, intro, body) in PAGES.items():
    p = os.path.join(ROOT, name)
    t = open(p, encoding='utf8').read()
    t = re.sub(r'(<header class="page-header">.*?<h1>).*?(</h1>)', lambda m: m.group(1) + title.replace('&', '&amp;') + m.group(2), t, count=1, flags=re.S)
    t = re.sub(r'(<header class="page-header">.*?</h1></div>)<p class="text-size-medium">.*?</p>', lambda m: m.group(1) + '<p class="text-size-medium">' + intro + '</p>', t, count=1, flags=re.S)
    t = re.sub(r'(<div class="text-rich-text w-richtext">).*?(</div></div></div></div></header>)', lambda m: m.group(1) + body.strip() + m.group(2), t, count=1, flags=re.S)
    t = re.sub(r'<title>.*?</title>', '<title>%s – Movees</title>' % title.replace('&', '&amp;'), t, count=1)
    open(p, 'w', encoding='utf8').write(t)
print('legal pages written')
