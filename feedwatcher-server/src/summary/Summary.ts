import { Span } from "@opentelemetry/sdk-trace";
import axios from "axios";
import * as fs from "fs-extra";
import * as path from "path";
import * as schedule from "node-schedule";
import sanitizeHtml from "sanitize-html";
import { Config } from "../Config";
import { OTelLogger, OTelTracer } from "../OTelContext";
import { User } from "../model/User";
import { UsersDataList } from "../users/UsersData";
import { DbUtilsQuerySQL } from "@devopsplaybook.io/common-utils";
import { NotificationsSendDigestForUser } from "../notifications/Notifications";
import { v4 as uuidv4 } from "uuid";

const logger = OTelLogger().createModuleLogger("Summary");

const LLM_TIMEOUT_MS = 60 * 1000;
export const SUMMARY_MAX_PROMPT_ITEMS = 100;
export const SUMMARY_MAX_PROMPT_CHARS = 20000;
export const SUMMARY_MAX_CONTENT_CHARS = 4000;
export const SUMMARY_DEFAULT_SYSTEM_PROMPT =
  "You summarize news feeds. Follow these rules strictly:\n" +
  "- Group items into categories (e.g., Technology, Politics, Science, Business, etc.).\n" +
  "- Use a markdown heading (##) for each category.\n" +
  "- Under each category, list highlights as bullet points. Keep each bullet to one or two sentences.\n" +
  "- Attribute each bullet to its source name (in parentheses at the end) when the source is identifiable.\n" +
  "- Do NOT include an introduction, conclusion, or any preamble. Start directly with the first category.\n" +
  "- Prioritize the most significant or impactful stories. Omit redundant or trivial items.\n" +
  "- If multiple sources report the same story, merge them into a single bullet and cite all sources.";

const CRON_MAX_LENGTH = 100;
const CRON_SAFE_CHARS = /^[0-9A-Za-z*,/\-\s?]+$/;

export function SummaryIsValidCron(cron: any): boolean {
  if (typeof cron !== "string") {
    return false;
  }
  const value = cron.trim();
  if (value.length === 0 || value.length > CRON_MAX_LENGTH) {
    return false;
  }
  if (!CRON_SAFE_CHARS.test(value)) {
    return false;
  }
  return value.split(/\s+/).length === 5;
}

let summaryFilePath: string;
let summaryCache: {
  path: string;
  mtimeMs: number;
  size: number;
  data: Record<string, any>;
} | null = null;

export async function SummaryInit(
  context: Span,
  config: Config,
): Promise<void> {
  const span = OTelTracer().startSpan("SummaryInit", context);
  try {
    const nextSummaryFilePath = path.join(config.DATA_DIR, "summary.json");
    if (nextSummaryFilePath !== summaryFilePath) {
      summaryCache = null;
    }
    summaryFilePath = nextSummaryFilePath;
    logger.info(`Summary storage initialized at: ${summaryFilePath}`);
    if (!config.LLM_API_KEY) {
      logger.warn("LLM_API_KEY not configured: summary generation disabled");
      return;
    }
    if (!(await fs.pathExists(summaryFilePath))) {
      logger.info("No summary file found, triggering initial generation");
      SummaryGenerate(config).catch((err) =>
        logger.error(`Failed to generate summaries on init: ${err.message}`),
      );
    }
    if (!SummaryIsValidCron(config.SUMMARY_SCHEDULE_CRON)) {
      logger.warn(
        `Invalid summary schedule cron '${config.SUMMARY_SCHEDULE_CRON}': skipping scheduling`,
      );
      return;
    }
    logger.info(
      `Scheduling summary generation: ${config.SUMMARY_SCHEDULE_CRON}`,
    );
    schedule.scheduleJob(config.SUMMARY_SCHEDULE_CRON, () => {
      SummaryGenerate(config).catch((err) =>
        logger.error(`Failed to generate scheduled summary: ${err.message}`),
      );
    });
  } finally {
    span.end();
  }
}

// Returns the parsed summary.json content, reusing the in-memory copy while
// the file's path, mtime and size are unchanged. Callers must treat the
// returned object as read-only.
async function readSummaryData(): Promise<Record<string, any> | null> {
  if (!summaryFilePath) {
    return null;
  }
  let stats: any;
  try {
    stats = await fs.stat(summaryFilePath);
  } catch {
    summaryCache = null;
    return null;
  }
  if (
    summaryCache &&
    summaryCache.path === summaryFilePath &&
    summaryCache.mtimeMs === stats.mtimeMs &&
    summaryCache.size === stats.size
  ) {
    return summaryCache.data;
  }
  const data = await fs.readJson(summaryFilePath);
  summaryCache = {
    path: summaryFilePath,
    mtimeMs: stats.mtimeMs,
    size: stats.size,
    data,
  };
  return data;
}

export async function SummaryGetCached(userId: string): Promise<{
  itemCount: number;
  summary: string;
  generatedAt: Date | null;
  status: "ok" | "error";
  error: string | null;
  errorAt: Date | null;
} | null> {
  try {
    const data = await readSummaryData();
    if (!data) {
      return null;
    }
    const entry = data[userId];
    if (!entry) {
      return null;
    }
    return {
      itemCount: entry.itemCount,
      summary: entry.summary,
      // Legacy entries without the new fields are read as a healthy summary.
      generatedAt: entry.generatedAt ? new Date(entry.generatedAt) : null,
      status: entry.status === "error" ? "error" : "ok",
      error: entry.error ?? null,
      errorAt: entry.errorAt ? new Date(entry.errorAt) : null,
    };
  } catch (error) {
    logger.error(`Failed to read summary for user ${userId}: ${error.message}`);
    return null;
  }
}

export async function SummaryGenerate(config: Config) {
  const span = OTelTracer().startSpan("SummaryGenerate");
  try {
    const users = await UsersDataList(span);
    let previousSummaries: Record<string, any> = {};
    try {
      if (summaryFilePath && (await fs.pathExists(summaryFilePath))) {
        previousSummaries = await fs.readJson(summaryFilePath);
      }
    } catch (error) {
      logger.warn(`Failed to read previous summaries: ${error.message}`);
    }
    const now = new Date().toISOString();
    const allSummaries: Record<string, any> = {};
    const freshSummaries: Record<
      string,
      { summary: string; error?: string }
    > = {};
    for (const user of users) {
      const result = await SummaryGenerateForUser(span, config, user);
      freshSummaries[user.id] = result;
      if (result.error) {
        const previous = previousSummaries[user.id];
        allSummaries[user.id] = previous
          ? {
              ...previous,
              status: "error",
              error: result.error,
              errorAt: now,
            }
          : {
              itemCount: 0,
              summary: "",
              generatedAt: null,
              status: "error",
              error: result.error,
              errorAt: now,
            };
      } else {
        allSummaries[user.id] = {
          itemCount: result.itemCount,
          summary: result.summary,
          generatedAt: now,
          status: "ok",
          error: null,
          errorAt: null,
        };
      }
    }
    // Write to a per-run temp file then rename so readers never see a partial
    // file and concurrent generations cannot clobber each other's temp file.
    const tmpFilePath = `${summaryFilePath}.${process.pid}.${uuidv4()}.tmp`;
    try {
      await fs.writeJson(tmpFilePath, allSummaries);
      await fs.rename(tmpFilePath, summaryFilePath);
      try {
        const stats = await fs.stat(summaryFilePath);
        summaryCache = {
          path: summaryFilePath,
          mtimeMs: stats.mtimeMs,
          size: stats.size,
          data: allSummaries,
        };
      } catch {
        summaryCache = null;
      }
    } catch (error) {
      summaryCache = null;
      try {
        await fs.remove(tmpFilePath);
      } catch {
        // temp file may not have been created
      }
      logger.error(`Failed to save summary file: ${error.message}`);
    }
    for (const user of users) {
      // Only a freshly generated summary is pushed: a preserved (stale) one
      // must not be re-sent, and a failed generation sends nothing.
      const result = freshSummaries[user.id];
      if (result && !result.error && result.summary.trim() !== "") {
        try {
          await NotificationsSendDigestForUser(span, user.id, result.summary);
        } catch (error) {
          logger.error(
            `Failed to send digest notification for user ${user.id}: ${error.message}`
          );
        }
      }
    }
  } finally {
    span.end();
  }
}

export async function SummaryGenerateForUser(
  context: Span,
  config: Config,
  user: User
): Promise<{
  itemCount: number;
  summary: string;
  error?: string;
}> {
  const span = OTelTracer().startSpan("SummaryGenerateForUser", context);
  try {
    const userId = user.id;
    const customPrompt = user.settings?.summaryPrompt?.trim() || "";
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const itemsRaw = await DbUtilsQuerySQL(
      span,
      "SELECT sources_items.id, sources_items.title, " +
        "substr(sources_items.content, 1, ?) AS content, " +
        "sources.name AS sourceName " +
        "FROM sources_items " +
        "JOIN sources ON sources_items.sourceId = sources.id " +
        "WHERE sources.userId = ? " +
        "  AND sources_items.datePublished >= ? " +
        "ORDER BY sources_items.datePublished DESC LIMIT ?",
      [
        SUMMARY_MAX_CONTENT_CHARS,
        userId,
        since.toISOString(),
        SUMMARY_MAX_PROMPT_ITEMS,
      ],
    );

    if (itemsRaw.length === 0) {
      return { itemCount: 0, summary: "" };
    }

    // Cap the prompt to the most recent items (the query is DESC-ordered) so a
    // busy day cannot grow the LLM request without bound.
    const newsLines: string[] = [];
    let promptChars = 0;
    for (const item of itemsRaw) {
      if (
        newsLines.length >= SUMMARY_MAX_PROMPT_ITEMS ||
        promptChars >= SUMMARY_MAX_PROMPT_CHARS
      ) {
        break;
      }
      const description = sanitizeHtml(String(item?.content || ""), {
        allowedTags: [],
        allowedAttributes: {},
      })
        .replace(/\s+/g, " ")
        .trim()
        .substring(0, 300);
      const line = `- [${item?.sourceName}] ${item?.title}: ${description}`;
      promptChars += line.length;
      newsLines.push(line);
    }
    const newsText = newsLines.join("\n");

    let summary = "";
    let error: string | undefined;
    try {
      const response = await axios.post(
        config.LLM_API_URL,
        {
          model: config.LLM_MODEL,
          messages: [
            {
              role: "system",
              content: customPrompt || SUMMARY_DEFAULT_SYSTEM_PROMPT,
            },
            {
              role: "user",
              content: `Summarize these news items:\n\n${newsText}`,
            },
          ],
        },
        {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.LLM_API_KEY}`,
          },
          timeout: LLM_TIMEOUT_MS,
        },
      );
      summary = response.data?.choices?.[0]?.message?.content || "";
      if (!summary.trim()) {
        // A 2xx with no content must not overwrite a good digest with "".
        error = "LLM returned an empty summary";
        logger.error(`  Failed to generate summary: ${error}`);
      }
    } catch (err: any) {
      error = String(err?.message ?? err).slice(0, 300);
      logger.error(`  Failed to generate summary: ${error}`);
    }

    return { itemCount: newsLines.length, summary, error };
  } finally {
    span.end();
  }
}
