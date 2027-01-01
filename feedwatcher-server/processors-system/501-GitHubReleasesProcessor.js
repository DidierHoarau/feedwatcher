// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadJson } = require("./lib/feed-cache");
const { sanitizeFeedItemUrl } = require("./lib/feed-item-url");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["github.com", "www.github.com"]);

function parseGitHubUrl(raw) {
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
  const match = /^\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) {
    return null;
  }
  let user;
  let repo;
  try {
    user = decodeURIComponent(match[1]);
    repo = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  if (!user || !repo) {
    return null;
  }
  return { user, repo };
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "GitHub Releases",
      description: "Follows the GitHub of a repository. <br/>" + "Expected URLs: https://github.com/[user]/[repo]",
      icon: "github",
    };
  },

  test: async (source) => {
    const parsed = parseGitHubUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    return { name: parsed.repo, icon: "github" };
  },

  fetchLatest: async (source, lastSourceItemSaved, context) => {
    const parsed = parseGitHubUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid GitHub URL: ${source.info.url}`);
    }
    const { user, repo } = parsed;
    const url =
      `https://api.github.com/repos/${encodeURIComponent(user)}/` +
      `${encodeURIComponent(repo)}/releases`;
    const data = await loadJson(url, context, FETCH_OPTIONS);
    const releases = Array.isArray(data) ? data : [];
    const sourceItems = [];
    for (const release of releases) {
      const sourceItem = {};
      sourceItem.url = sanitizeFeedItemUrl(release.html_url);
      sourceItem.title = `${user}/${repo}: ${release.name}`;
      sourceItem.content = release.body || "";
      sourceItem.datePublished = new Date(release.created_at);
      sourceItems.push(sourceItem);
    }
    return sourceItems;
  },
};
