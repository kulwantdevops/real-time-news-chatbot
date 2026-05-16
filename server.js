const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, "public");

const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg"
};

const SOURCE_SETS = {
  news: [
    {
      name: "BBC News",
      homepage: "https://www.bbc.com/news",
      url: "https://feeds.bbci.co.uk/news/rss.xml"
    },
    {
      name: "Google News India",
      homepage: "https://news.google.com",
      url: "https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en"
    }
  ],
  cricket: [
    {
      name: "ESPNcricinfo",
      homepage: "https://www.espncricinfo.com",
      url: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml"
    },
    {
      name: "Google News Cricket",
      homepage: "https://news.google.com",
      url: "https://news.google.com/rss/search?q=cricket%20India%20OR%20IPL%20OR%20ICC&hl=en-IN&gl=IN&ceid=IN:en"
    }
  ]
};

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "give",
  "get",
  "i",
  "in",
  "is",
  "it",
  "latest",
  "live",
  "me",
  "news",
  "of",
  "on",
  "popular",
  "show",
  "tell",
  "the",
  "to",
  "today",
  "update",
  "updates",
  "what",
  "with"
]);

const INTENT_PATTERNS = {
  cricket: /\b(cricket|ipl|icc|bcci|t20|odi|test match|world cup|wpl|score|scorecard|kohli|rohit|dhoni)\b/i,
  election: /\b(election|elections|vote|voting|poll|polls|candidate|campaign|result|results|constituency|assembly|lok sabha|rajya sabha|bjp|congress|ballot)\b/i,
  news: /\b(news|headline|headlines|trending|popular|breaking|latest|current|internet|viral)\b/i
};

function sendJson(response, statusCode, data) {
  const body = JSON.stringify(data, null, 2);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(body);
}

function sendText(response, statusCode, text) {
  response.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(text);
}

function safeStaticPath(requestPath) {
  const cleanPath = requestPath === "/" ? "/index.html" : requestPath;
  const decodedPath = decodeURIComponent(cleanPath.split("?")[0]);
  const normalized = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    return null;
  }
  return filePath;
}

function serveStatic(request, response) {
  const filePath = safeStaticPath(request.url);
  if (!filePath) {
    sendText(response, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendText(response, 404, "Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "content-type": STATIC_TYPES[ext] || "application/octet-stream",
      "cache-control": "no-store"
    });
    response.end(data);
  });
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

async function fetchText(url) {
  if (typeof fetch !== "function") {
    throw new Error("This app needs Node.js 18 or newer because it uses the built-in fetch API.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        accept: "application/rss+xml, application/xml, text/xml, */*;q=0.8",
        "user-agent": "LiveNewsChatbot/1.0 (+https://localhost)"
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

function decodeEntities(value = "") {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([a-f0-9]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function decodeHtml(value = "") {
  let text = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  text = decodeEntities(decodeEntities(text));
  return text
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTag(block, tagName) {
  const pattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = block.match(pattern);
  return decodeHtml(match ? match[1] : "");
}

function getAtomLink(block) {
  const match = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i);
  return match ? decodeHtml(match[1]) : "";
}

function parseFeed(xml, source) {
  const blocks = [
    ...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)
  ].map((match) => match[0]);

  return blocks
    .map((block) => {
      const title = getTag(block, "title");
      const link = getTag(block, "link") || getAtomLink(block);
      const summary =
        getTag(block, "description") ||
        getTag(block, "summary") ||
        getTag(block, "content:encoded") ||
        getTag(block, "content");
      const publishedRaw =
        getTag(block, "pubDate") ||
        getTag(block, "published") ||
        getTag(block, "updated") ||
        getTag(block, "dc:date");
      const sourceName = getTag(block, "source") || source.name;
      const publishedAt = publishedRaw ? new Date(publishedRaw) : null;

      return {
        title,
        link,
        summary: trimText(summary, 220),
        source: sourceName,
        sourceGroup: source.name,
        homepage: source.homepage,
        publishedAt: publishedAt && !Number.isNaN(publishedAt.getTime()) ? publishedAt.toISOString() : null
      };
    })
    .filter((item) => item.title && item.link);
}

function trimText(text, maxLength) {
  if (!text) {
    return "";
  }
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1).trim()}...`;
}

function detectIntent(message) {
  if (INTENT_PATTERNS.cricket.test(message)) {
    return "cricket";
  }
  if (INTENT_PATTERNS.election.test(message)) {
    return "election";
  }
  if (INTENT_PATTERNS.news.test(message)) {
    return "news";
  }
  return "search";
}

function extractKeywords(message) {
  return message
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
    .slice(0, 10);
}

function buildSearchUrl(query) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
}

function buildBingSearchUrl(query) {
  return `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
}

function buildSources(intent, message) {
  const query = message.trim();

  if (intent === "news") {
    return SOURCE_SETS.news;
  }

  if (intent === "cricket") {
    const focusedQuery = query.length > 8 ? `${query} cricket` : "latest cricket India IPL ICC";
    return [
      ...SOURCE_SETS.cricket,
      {
        name: "Google News Search",
        homepage: "https://news.google.com",
        url: buildSearchUrl(focusedQuery)
      }
    ];
  }

  if (intent === "election") {
    const focusedQuery = query.length > 8 ? `${query} election updates` : "latest election updates India";
    return [
      {
        name: "Google News Elections",
        homepage: "https://news.google.com",
        url: buildSearchUrl(focusedQuery)
      },
      {
        name: "Bing News Elections",
        homepage: "https://www.bing.com/news",
        url: buildBingSearchUrl(focusedQuery)
      }
    ];
  }

  return [
    {
      name: "Google News Search",
      homepage: "https://news.google.com",
      url: buildSearchUrl(query)
    },
    {
      name: "Bing News Search",
      homepage: "https://www.bing.com/news",
      url: buildBingSearchUrl(query)
    }
  ];
}

async function collectItems(sources) {
  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      const xml = await fetchText(source.url);
      return parseFeed(xml, source);
    })
  );

  const errors = [];
  const items = [];

  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      items.push(...result.value);
    } else {
      errors.push({
        source: sources[index].name,
        message: result.reason.message
      });
    }
  });

  return {
    errors,
    items: dedupeItems(items)
  };
}

function dedupeItems(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function scoreItem(item, keywords, intent) {
  const haystack = `${item.title} ${item.summary} ${item.source}`.toLowerCase();
  const keywordScore = keywords.reduce((score, keyword) => {
    return haystack.includes(keyword) ? score + 8 : score;
  }, 0);
  const publishedScore = item.publishedAt ? Math.max(0, 24 - hoursAgo(item.publishedAt)) : 0;
  const sourceBoost =
    intent === "cricket" && /espncricinfo/i.test(item.sourceGroup)
      ? 6
      : intent === "news" && /google news/i.test(item.sourceGroup)
        ? 4
        : 0;

  return keywordScore + publishedScore + sourceBoost;
}

function hoursAgo(isoDate) {
  const diff = Date.now() - new Date(isoDate).getTime();
  return Math.floor(diff / 36e5);
}

function sortAndLimit(items, message, intent) {
  const keywords = extractKeywords(message);
  return items
    .map((item) => ({
      ...item,
      score: scoreItem(item, keywords, intent)
    }))
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0);
    })
    .slice(0, 8);
}

function formatDate(isoDate) {
  if (!isoDate) {
    return "time not listed";
  }
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata"
  }).format(new Date(isoDate));
}

function buildAnswer(message, intent, items, sources, errors) {
  const topic = message.trim();
  const introByIntent = {
    news: "Here are the latest popular headlines I found from the live news feeds.",
    election: "Here are the newest election-related updates I found for your query.",
    cricket: "Here are the newest cricket updates I found for your query.",
    search: `Here are the newest internet news results I found for "${topic}".`
  };

  if (!items.length) {
    const sourceNames = sources.map((source) => source.name).join(", ");
    const errorLine = errors.length
      ? ` Some sources did not answer right now: ${errors.map((error) => `${error.source} (${error.message})`).join("; ")}.`
      : "";
    return `I could not find fresh results for "${topic}" from ${sourceNames}.${errorLine} Try a more specific query, like "India election results", "IPL live updates", or "technology headlines".`;
  }

  const lines = [
    introByIntent[intent],
    "",
    ...items.slice(0, 5).map((item, index) => {
      const summary = item.summary ? ` - ${item.summary}` : "";
      return `${index + 1}. ${item.title} (${item.source}, ${formatDate(item.publishedAt)})${summary}`;
    })
  ];

  if (errors.length) {
    lines.push("");
    lines.push(`Note: ${errors.length} source${errors.length > 1 ? "s" : ""} could not be reached, so I used the sources that responded.`);
  }

  lines.push("");
  lines.push("Open the linked source cards below for the full story and verification.");
  return lines.join("\n");
}

async function handleChat(request, response) {
  try {
    const rawBody = await readRequestBody(request);
    const body = rawBody ? JSON.parse(rawBody) : {};
    const message = String(body.message || "").trim();

    if (!message) {
      sendJson(response, 400, {
        error: "Please type a question first."
      });
      return;
    }

    const intent = detectIntent(message);
    const sources = buildSources(intent, message);
    const { items, errors } = await collectItems(sources);
    const selectedItems = sortAndLimit(items, message, intent);

    sendJson(response, 200, {
      answer: buildAnswer(message, intent, selectedItems, sources, errors),
      intent,
      updatedAt: new Date().toISOString(),
      sources: sources.map(({ name, homepage }) => ({ name, homepage })),
      errors,
      items: selectedItems.map(({ score, ...item }) => item)
    });
  } catch (error) {
    sendJson(response, 500, {
      error: "The chatbot could not fetch live updates right now.",
      details: error.message
    });
  }
}

const server = http.createServer((request, response) => {
  if (request.method === "POST" && request.url === "/api/chat") {
    handleChat(request, response);
    return;
  }

  if (request.method === "GET") {
    serveStatic(request, response);
    return;
  }

  sendText(response, 405, "Method not allowed");
});

server.listen(PORT, () => {
  console.log(`Live news chatbot is running at http://localhost:${PORT}`);
});
