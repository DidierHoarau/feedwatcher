// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadJson } = require("./lib/feed-cache");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["themoviedb.org", "www.themoviedb.org"]);

function parseTmdbPersonUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  const match = /^\/person\/(\d+)(?:-|\/|$)/.exec(url.pathname);
  if (!match) {
    return null;
  }
  return { personId: match[1] };
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    let infokey = "";
    // eslint-disable-next-line no-undef
    if (!process.env.FEEDWATCHER_TMDB_API_KEY) {
      infokey =
        "<br /><small><small><small>Note: the API Key for this processor is not yet configured.</small></small></small>";
    }
    return {
      title: "TMDB Person",
      description:
        "Follows updates related to an actor, director, ...<br/>" +
        "Expected URLs: https://www.themoviedb.org/person/[person]" +
        infokey,
      icon: "film",
    };
  },

  test: async (source, context) => {
    // eslint-disable-next-line no-undef
    const API_KEY = process.env.FEEDWATCHER_TMDB_API_KEY;
    if (!API_KEY) {
      return null;
    }
    const parsed = parseTmdbPersonUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    const personInfo = await loadJson(
      `https://api.themoviedb.org/3/person/${parsed.personId}?api_key=${encodeURIComponent(API_KEY)}`,
      context,
      FETCH_OPTIONS,
    );
    if (personInfo && personInfo.name) {
      return { name: personInfo.name, icon: "film" };
    }
    return null;
  },

  fetchLatest: async (source, lastSourceItemSaved, context) => {
    // eslint-disable-next-line no-undef
    const API_KEY = process.env.FEEDWATCHER_TMDB_API_KEY;
    if (!API_KEY) {
      return null;
    }
    const parsed = parseTmdbPersonUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid TMDB URL: ${source.info.url}`);
    }
    const personId = parsed.personId;
    const personCredit = await loadJson(
      `https://api.themoviedb.org/3/person/${personId}/movie_credits?api_key=${encodeURIComponent(API_KEY)}`,
      context,
      FETCH_OPTIONS,
    );

    const castCredits = Array.isArray(personCredit?.cast)
      ? personCredit.cast
      : [];
    const crewCredits = Array.isArray(personCredit?.crew)
      ? personCredit.crew
      : [];

    const sourceItems = [];
    const knownItems = { cast: [], crew: [] };
    for (const cast of castCredits) {
      knownItems.cast.push(cast.id);
    }
    for (const crew of crewCredits) {
      knownItems.crew.push(crew.id);
    }
    const savedKnownItems = lastSourceItemSaved?.info?.knownItems;
    const knownCast = Array.isArray(savedKnownItems?.cast)
      ? savedKnownItems.cast
      : [];
    const knownCrew = Array.isArray(savedKnownItems?.crew)
      ? savedKnownItems.crew
      : [];

    for (const cast of castCredits) {
      if (!lastSourceItemSaved || knownCast.indexOf(cast.id) < 0) {
        const sourceItem = {};
        sourceItem.url = source.info.url;
        sourceItem.title = `Actor: ${cast.title}`;
        sourceItem.content = `Movie: ${cast.title}${
          cast.title !== cast.original_title ? "(" + cast.original_title + ")" : ""
        }<br/>Release Date: ${cast.release_date}<br />Character: ${cast.character}<br />${cast.overview}`;
        sourceItem.datePublished = new Date();
        sourceItem.info = {
          knownItems,
          type: "cast",
          castId: cast.id,
          // Credit rows share the source URL: dedupe on a stable per-item id.
          itemId: `cast:${cast.id}`,
        };
        sourceItems.push(sourceItem);
      }
    }

    for (const crew of crewCredits) {
      if (!lastSourceItemSaved || knownCrew.indexOf(crew.id) < 0) {
        const sourceItem = {};
        sourceItem.url = source.info.url;
        sourceItem.title = `${crew.job}: ${crew.title}`;
        sourceItem.content = `Movie: ${crew.title}${
          crew.title !== crew.original_title ? "(" + crew.original_title + ")" : ""
        }<br/>Release Date: ${crew.release_date}<br />Job: ${crew.job}<br />${crew.overview}`;
        sourceItem.datePublished = new Date();
        sourceItem.info = {
          knownItems,
          type: "crew",
          crewId: crew.id,
          // Credit rows share the source URL: dedupe on a stable per-item id.
          itemId: `crew:${crew.id}`,
        };
        sourceItems.push(sourceItem);
      }
    }

    return sourceItems;
  },
};
