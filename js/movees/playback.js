// Third-party playback servers (embed players). EVERY provider here is DISABLED by default.
//
// Movees does not host, proxy, scrape or redistribute any video. A provider is only usable when the site owner
//   1. lists its id in MOVEES_CONFIG.playback.enabled, AND
//   2. writes MOVEES_CONFIG.playback.rightsStatement: a sentence stating the licence/permission under which that provider
//      may be used for the titles shown (at least 20 characters).
// Having a public embed URL is NOT permission to distribute copyrighted content, and Movees has NOT verified the legal status,
// terms of use, availability or behaviour of any provider below (status "unverified"). Enabling one is the owner's decision
// and responsibility; do not enable a provider you cannot show rights for. Players are never given popups, and no automatic
// failover is implemented: the visitor chooses the server and can pick another.
(function () {
  var M = window.Movees;

  function id9(v) { return typeof v === 'number' || typeof v === 'string' ? /^[1-9][0-9]{0,8}$/.test(String(v)) : false; }
  function seasonOk(v) { return /^(0|[1-9][0-9]?)$/.test(String(v)); }       // 0 = specials, up to 99
  function episodeOk(v) { return /^[1-9][0-9]{0,3}$/.test(String(v)); }     // 1 to 9999

  // Each provider: origin (the only host a built URL may point at), movie(tmdbId), tv(tmdbId, season, episode).
  // Arguments are validated before a builder runs, so templates may interpolate them directly.
  var PROVIDERS = [
    { id: 'vidlink', name: 'Server 1: Vidlink', origin: 'https://vidlink.pro',
      movie: function (i) { return 'https://vidlink.pro/movie/' + i + '?primaryColor=84b975&secondaryColor=18181b'; },
      tv: function (i, s, e) { return 'https://vidlink.pro/tv/' + i + '/' + s + '/' + e + '?primaryColor=84b975&secondaryColor=18181b'; } },
    { id: 'vidy', name: 'Server 2: Vidy', origin: 'https://vidy.st',
      movie: function (i) { return 'https://vidy.st/movie/' + i + '?color=84b975'; },
      tv: function (i, s, e) { return 'https://vidy.st/tv/' + i + '/' + s + '/' + e + '?color=84b975'; } },
    { id: 'vidsrc-cc', name: 'Server 3: Vidsrc CC', origin: 'https://vidsrc.cc',
      movie: function (i) { return 'https://vidsrc.cc/v2/embed/movie/' + i; },
      tv: function (i, s, e) { return 'https://vidsrc.cc/v2/embed/tv/' + i + '/' + s + '/' + e; } },
    { id: 'vidsrc-xyz', name: 'Server 4: Vidsrc XYZ', origin: 'https://vidsrc.xyz',
      movie: function (i) { return 'https://vidsrc.xyz/embed/movie?tmdb=' + i; },
      tv: function (i, s, e) { return 'https://vidsrc.xyz/embed/tv?tmdb=' + i + '&season=' + s + '&episode=' + e; } },
    { id: 'embedsu', name: 'Server 5: EmbedSU', origin: 'https://embed.su',
      movie: function (i) { return 'https://embed.su/embed/movie/' + i; },
      tv: function (i, s, e) { return 'https://embed.su/embed/tv/' + i + '/' + s + '/' + e; } },
    { id: 'autoembed', name: 'Server 6: AutoEmbed', origin: 'https://player.autoembed.cc',
      movie: function (i) { return 'https://player.autoembed.cc/embed/movie/' + i; },
      tv: function (i, s, e) { return 'https://player.autoembed.cc/embed/tv/' + i + '/' + s + '/' + e; } },
    { id: 'multiembed', name: 'Server 7: MultiEmbed', origin: 'https://multiembed.mov',
      movie: function (i) { return 'https://multiembed.mov/?video_id=' + i + '&tmdb=1'; },
      tv: function (i, s, e) { return 'https://multiembed.mov/?video_id=' + i + '&tmdb=1&s=' + s + '&e=' + e; } },
    { id: 'moviesapi', name: 'Server 8: MoviesAPI Club', origin: 'https://moviesapi.club',
      movie: function (i) { return 'https://moviesapi.club/movie/' + i; },
      tv: function (i, s, e) { return 'https://moviesapi.club/tv/' + i + '-' + s + '-' + e; } },
    { id: 'smashystream', name: 'Server 9: SmashyStream', origin: 'https://embed.smashystream.com',
      movie: function (i) { return 'https://embed.smashystream.com/playere.php?tmdb=' + i; },
      tv: function (i, s, e) { return 'https://embed.smashystream.com/playere.php?tmdb=' + i + '&season=' + s + '&episode=' + e; } },
    { id: 'twoembed', name: 'Server 10: 2Embed', origin: 'https://www.2embed.cc',
      movie: function (i) { return 'https://www.2embed.cc/embed/' + i; },
      tv: function (i, s, e) { return 'https://www.2embed.cc/embedtv/' + i + '&s=' + s + '&e=' + e; } }
  ];
  PROVIDERS.forEach(function (p) { p.status = 'disabled'; p.verification = 'unverified'; });

  function find(idv) { return PROVIDERS.filter(function (p) { return p.id === idv; })[0] || null; }
  function checked(url, p) {
    // Defence in depth: whatever the template produced must still be https on the provider's own origin.
    return url.indexOf(p.origin + '/') === 0 && /^https:[/][/][a-z0-9.-]+[/]/.test(url) ? url : '';
  }

  M.playback = {
    PROVIDERS: PROVIDERS,
    validId: id9, validSeason: seasonOk, validEpisode: episodeOk,
    // '' when any input is invalid or the provider is unknown. Never throws.
    movieUrl: function (providerId, tmdbId) {
      var p = find(providerId);
      return p && id9(tmdbId) ? checked(p.movie(String(tmdbId)), p) : '';
    },
    tvUrl: function (providerId, tmdbId, season, episode) {
      var p = find(providerId);
      return p && id9(tmdbId) && seasonOk(season) && episodeOk(episode) ? checked(p.tv(String(tmdbId), String(Number(season)), String(Number(episode))), p) : '';
    },
    // The providers the site owner has switched on WITH a rights statement. Empty by default.
    available: function () {
      var c = (M.config && M.config.playback) || {};
      var statement = typeof c.rightsStatement === 'string' ? c.rightsStatement.trim() : '';
      var want = Array.isArray(c.enabled) ? c.enabled : [];
      if (want.length && statement.length < 20) {
        console.warn('[Movees] playback.enabled is set but playback.rightsStatement is missing or too short; playback stays off.');
        return [];
      }
      return PROVIDERS.filter(function (p) { return want.indexOf(p.id) !== -1; });
    },
    rightsStatement: function () { return ((M.config && M.config.playback && M.config.playback.rightsStatement) || '').trim().slice(0, 400); }
  };
})();
