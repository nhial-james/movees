// Movees runtime configuration. Edit this file (or generate it with `node tools/write-config.mjs`)
// to enable optional data sources.
//
// SECURITY: this file is public. Anything placed here can be read by every
// visitor, so a TMDB key written here is NOT secret. To keep a key private,
// leave apiKey/accessToken empty, run `node server/tmdb-proxy.mjs` (or deploy
// it as a serverless function) with the key in an environment variable, and
// set tmdb.proxyUrl to the proxy's address. See README.md.
window.MOVEES_CONFIG = {
  tmdb: {
    apiKey: '',        // TMDB v3 API key (public if set here)
    accessToken: '',   // or a TMDB v4 "API Read Access Token" (also public if set here)
    proxyUrl: '',      // e.g. 'https://api.example.com': the Movees proxy (TMDB, OMDb, Spotify, Reddit; keeps keys server-side)
    language: 'en-US',
    region: 'US'       // ISO 3166-1 country for "where to watch" provider lists
  },
  // AniList (anime + manga) needs no credentials.
  anilist: { endpoint: 'https://graphql.anilist.co' },
  // Live content: URL of a JSON feed you are licensed to display. Empty = off.
  // Expected shape is documented in README.md and data/live.sample.json.
  live: { feedUrl: '' },
  // Newsletter/contact forms: an https endpoint that accepts a form POST (e.g. a Formspree form URL).
  // Empty = the forms say they are not connected instead of pretending to send.
  forms: { endpoint: '' },
  // Public origin of this site (https, no path), used for canonical URLs and structured data on dynamic pages.
  // Empty = none are written. Set it to the real production domain at deploy time (MOVEES_SITE_URL).
  siteUrl: '',
  // In-page playback servers (third-party embeds). OFF by default and not verified as licensed. To enable a server list its id in
  // `enabled` AND state the rights under which it may be used in `rightsStatement` (see js/movees/playback.js and README).
  playback: { enabled: [], rightsStatement: '' }
};
