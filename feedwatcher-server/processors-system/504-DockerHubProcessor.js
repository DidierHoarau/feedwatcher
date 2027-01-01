// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadJson } = require("./lib/feed-cache");

const FETCH_OPTIONS = {
  timeoutMs: 30000,
  maxContentLength: 5 * 1024 * 1024,
};

const ALLOWED_HOSTS = new Set(["hub.docker.com", "www.hub.docker.com"]);

function parseDockerHubUrl(raw) {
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
  let match = /^\/(r|_)\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  let repoUser;
  let repoImage;
  if (match) {
    repoUser = match[2] === "_" ? "library" : match[2];
    repoImage = match[3];
  } else {
    match = /^\/_\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) {
      return null;
    }
    repoUser = "library";
    repoImage = match[1];
  }
  try {
    repoUser = decodeURIComponent(repoUser);
    repoImage = decodeURIComponent(repoImage);
  } catch {
    return null;
  }
  if (!repoUser || !repoImage) {
    return null;
  }
  return { repoUser, repoImage };
}

// eslint-disable-next-line no-undef
module.exports = {
  //
  getInfo: () => {
    return {
      title: "Docker Hub Image",
      description:
        "Follows new tag from Docker Hub Image. <br/>" + "Expected URLs: https://hub.docker.com/[user]/[image]",
      icon: "code",
    };
  },

  test: async (source) => {
    const parsed = parseDockerHubUrl(source.info.url);
    if (!parsed) {
      return null;
    }
    return {
      name: `DockerHub ${parsed.repoUser}/${parsed.repoImage}`,
      icon: "code",
    };
  },

  fetchLatest: async (source, lastSourceItemSaved, context) => {
    const parsed = parseDockerHubUrl(source.info.url);
    if (!parsed) {
      throw new Error(`Invalid Docker Hub URL: ${source.info.url}`);
    }
    const { repoUser, repoImage } = parsed;
    const url =
      `https://hub.docker.com/v2/repositories/${encodeURIComponent(repoUser)}/` +
      `${encodeURIComponent(repoImage)}/tags`;
    const data = await loadJson(url, context, FETCH_OPTIONS);
    const tags =
      data && Array.isArray(data.results) ? data.results : [];
    const sourceItems = [];
    for (const item of tags) {
      const sourceItem = {};
      sourceItem.url = source.info.url;
      sourceItem.title = `${repoUser}/${repoImage}:${item.name}`;
      sourceItem.content =
        `Image: ${repoUser}/${repoImage}<br />` + `Tag: ${item.name}<br />` + `Size: ${item.full_size}<br />`;
      sourceItem.datePublished = new Date(item.tag_last_pushed);
      // Items share the source URL, so they need a stable per-item identity.
      sourceItem.info = { itemId: item.name };
      sourceItems.push(sourceItem);
    }
    return sourceItems;
  },
};
