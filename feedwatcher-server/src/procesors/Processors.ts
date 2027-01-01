import { Span } from "@opentelemetry/sdk-trace";
import { Config } from "../Config";
import { SourceItemStatus } from "../model/SourceItemStatus";
import {
  SourceFetchErrorClass,
  SourceFetchErrorClassify,
  SourceFetchErrorInfo,
} from "../model/SourceFetchError";
import { SourceShouldAutoDisable } from "../model/SourceHealth";
import * as fs from "fs-extra";
import * as path from "path";
import { find, merge, sortBy } from "lodash";
import { Source } from "../model/Source";
import { v4 as uuidv4 } from "uuid";
import { ProcessorInfo } from "../model/ProcessorInfo";
import { UserProcessorInfoStatus } from "../model/UserProcessorInfoStatus";
import { UserProcessorInfo } from "../model/UserProcessorInfo";
import {
  SourcesDataListForUser,
  SourcesDataUpdate,
} from "../sources/SourcesData";
import {
  SourceItemsDataAddMany,
  SourceItemsDataGetLastForSource,
  SourceItemDateNormalize,
} from "../sources/SourceItemsData";
import {
  SourcesFetchStateDataGet,
  SourcesFetchStateDataSave,
} from "../sources/SourcesFetchStateData";
import { OTelLogger, OTelTracer } from "../OTelContext";
import { NewsletterFetchOptionsForSource } from "../sources/NewsletterFetch";
import {
  newsletterRedactText,
  newsletterRedactUrl,
} from "../sources/NewsletterMatching";
import { ProcessorsPoolGet } from "./ProcessorsPool";

const logger = OTelLogger().createModuleLogger("Processor");
let config: Config;
let processorsFiles = [];
const userProcessorInfoStatus: UserProcessorInfo[] = [];
const sourcesInFlight = new Set<string>();

export type ProcessorsFetchOutcomeErrorClass =
  | SourceFetchErrorClass
  | "circuitOpen"
  | "noProcessor";

export interface ProcessorsFetchOutcome {
  sourceId: string;
  processed: boolean;
  skipped?: boolean;
  errorClass: ProcessorsFetchOutcomeErrorClass | null;
  status: number | null;
  circuitOpen: boolean;
}

const feedCacheLib = require(path.join(
  __dirname,
  "../../processors-system/lib/feed-cache.js",
));

function feedFetchContext(validators, signal, info) {
  return feedCacheLib.createFeedFetchContext({
    validators,
    signal,
    ...NewsletterFetchOptionsForSource(info),
  });
}

export async function ProcessorsInit(
  context: Span,
  configIn: Config,
): Promise<void> {
  const span = OTelTracer().startSpan("ProcessorsInit", context);
  config = configIn;
  const ssrfHttp = require(path.join(
    __dirname,
    "../../processors-system/lib/ssrf-http.js",
  ));
  ssrfHttp.configure({
    allowPrivateNetwork: configIn.SOURCE_ALLOW_PRIVATE_NETWORK === true,
  });
  for (const processorsFile of await fs.readdir(config.PROCESSORS_USER)) {
    if (path.extname(processorsFile) === ".js") {
      processorsFiles.push({
        name: processorsFile,
        path: `${path.resolve(config.PROCESSORS_USER)}/${processorsFile}`,
      });
    }
  }
  for (const processorsFile of await fs.readdir(config.PROCESSORS_SYSTEM)) {
    if (path.extname(processorsFile) === ".js") {
      processorsFiles.push({
        name: processorsFile,
        path: `${path.resolve(config.PROCESSORS_SYSTEM)}/${processorsFile}`,
      });
    }
  }
  processorsFiles = sortBy(processorsFiles, ["name"]);
  logger.info(`Found ${processorsFiles.length} processors`, span);

  span.end();
}

export async function ProcessorsGetInfos(
  context: Span,
): Promise<ProcessorInfo[]> {
  const span = OTelTracer().startSpan("ProcessorsGetInfos", context);
  const processorInfos = [];
  for (const processorsFile of processorsFiles) {
    try {
      const processor = await ProcessorsLoadFile(processorsFile);
      processorInfos.push(processor.getInfo());
      // oxlint-disable-next-line no-unused-vars
    } catch (err) {
      logger.warn(
        `Failed to load processor ${processorsFile.name}: ${err.message}`,
        span,
      );
    }
  }
  span.end();
  return processorInfos;
}

export async function ProcessorsCheckSource(
  context: Span,
  source: Source,
): Promise<string | null> {
  const span = OTelTracer().startSpan("ProcessorsCheckSource", context);
  let lastError: Error = null;
  if (!source.info.processorPath) {
    userProcessorInfoStatusStart(source.userId);
    const sourceContext = feedFetchContext(null, null, source.info);
    let processed = false;
    for (const processorsFile of processorsFiles) {
      if (!processed) {
        try {
          const processor = await ProcessorsLoadFile(processorsFile);
          const sourceInfo = await processor.test(source, sourceContext);
          if (sourceInfo) {
            sourceInfo.processorPath = processorsFile.path;
            source.name = sourceInfo.name;
            if (!source.info) {
              source.info = {};
            }
            source.info = merge(source.info, sourceInfo);
            await SourcesDataUpdate(span, source);
            processed = true;
          }
        } catch (err) {
          logger.warn(
            `Processor ${processorsFile.name} failed to test source ${source.id} (${newsletterRedactUrl(source.info.url)}): ${err.message}`,
            span,
          );
          lastError = err;
        }
      }
    }
    userProcessorInfoStatusStop(source.userId);
  }
  span.end();
  return lastError
    ? newsletterRedactText(
        lastError.message ? lastError.message : String(lastError),
      )
    : null;
}

export interface ProcessorPreviewItem {
  title: string;
  url: string;
  datePublished: Date | string | null;
  thumbnail: string;
}

export interface ProcessorPreview {
  processorTitle: string;
  processorIcon: string;
  name: string;
  items: ProcessorPreviewItem[];
}

// Detects the processor for a transient (unsaved) source and fetches a small
// sample of its latest items. Nothing is persisted: unlike
// ProcessorsCheckSource this never calls SourcesDataUpdate.
export async function ProcessorsPreviewSource(
  context: Span,
  source: Source,
): Promise<{ preview: ProcessorPreview | null; error: string | null }> {
  const span = OTelTracer().startSpan("ProcessorsPreviewSource", context);
  let lastError: Error = null;
  let preview: ProcessorPreview | null = null;
  const sourceContext = feedFetchContext(null, null, source.info);
  userProcessorInfoStatusStart(source.userId);
  try {
    for (const processorsFile of processorsFiles) {
      if (preview) {
        break;
      }
      try {
        const processor = await ProcessorsLoadFile(processorsFile);
        const sourceInfo = await processor.test(source, sourceContext);
        if (sourceInfo) {
          sourceInfo.processorPath = processorsFile.path;
          source.name = sourceInfo.name;
          if (!source.info) {
            source.info = {};
          }
          source.info = merge(source.info, sourceInfo);
          const sourceItems = await processor.fetchLatest(
            source,
            null,
            sourceContext,
          );
          preview = {
            processorTitle: processor.getInfo().title,
            processorIcon: sourceInfo.icon || "",
            name: sourceInfo.name,
            items: sourceItems.slice(0, 5).map((sourceItem: any) => ({
              title: sourceItem.title || "",
              url: sourceItem.url || "",
              datePublished: sourceItem.datePublished || null,
              thumbnail: sourceItem.thumbnail || "",
            })),
          };
        }
      } catch (err) {
        logger.warn(
          `Processor ${processorsFile.name} failed to preview source ${newsletterRedactUrl(source.info.url)}: ${err.message}`,
          span,
        );
        lastError = err;
      }
    }
  } finally {
    userProcessorInfoStatusStop(source.userId);
  }
  span.end();
  return {
    preview,
    error: lastError
      ? newsletterRedactText(
          lastError.message ? lastError.message : String(lastError),
        )
      : null,
  };
}

export async function ProcessorsFetchSourceItemsForUser(
  context: Span,
  userId: string,
) {
  const span = OTelTracer().startSpan(
    "ProcessorsFetchSourceItemsForUser",
    context,
  );
  try {
    const sources = await SourcesDataListForUser(span, userId);
    await Promise.all(
      sources.map((source) =>
        ProcessorsPoolGet().add(async (signal) => {
          const fetchSpan = OTelTracer().startSpan("FetchSourceItems", span);
          try {
            await ProcessorsFetchSourceItems(fetchSpan, source, signal);
          } catch (err) {
            logger.error(
              `FetchSourceItems failed for source ${source.id}`,
              err,
              fetchSpan,
            );
          } finally {
            fetchSpan.end();
          }
        }),
      ),
    );
  } finally {
    span.end();
  }
}

export async function ProcessorsFetchSourceItems(
  context: Span,
  source: Source,
  signal?: AbortSignal,
  options?: { suppressFailureLog?: boolean },
): Promise<ProcessorsFetchOutcome> {
  if (sourcesInFlight.has(source.id)) {
    return {
      sourceId: source.id,
      processed: false,
      skipped: true,
      errorClass: null,
      status: null,
      circuitOpen: false,
    };
  }

  sourcesInFlight.add(source.id);
  userProcessorInfoStatusStart(source.userId);
  let processed = false;
  let lastError: Error = null;
  let lastErrorInfo: SourceFetchErrorInfo = null;
  let circuitOpen = false;

  try {
    const lastSourceItemSaved = await SourceItemsDataGetLastForSource(
      context,
      source.id,
    );
    // HTTP validators are only meaningful for a source whose processor was
    // already detected: running a conditional GET before the initial import
    // would answer 304 and never store the first items.
    const fetchState =
      source.info && source.info.processorPath
        ? await SourcesFetchStateDataGet(context, source.id)
        : null;
    const sourceContext = feedFetchContext(
      fetchState && source.info.url && fetchState.url === source.info.url
        ? fetchState
        : null,
      signal,
      source.info,
    );
    const baselineDate = SourceItemBaselineDate(source, lastSourceItemSaved);
    const savedProcessor = SourceProcessorFile(source);
    const candidateProcessors = savedProcessor
      ? [savedProcessor]
      : processorsFiles;
    for (const processorsFile of candidateProcessors) {
      if (!processed) {
        let processorMatched = false;
        try {
          const processor = await ProcessorsLoadFile(processorsFile);
          if (await processor.test(source, sourceContext)) {
            processorMatched = true;
            let skippedItemCount = 0;
            let lastItemDate: Date = null;
            const newSourceItems = await processor.fetchLatest(
              source,
              lastSourceItemSaved,
              sourceContext,
            );
            const sourceItemsToSave = [];
            for (const newSourceItem of newSourceItems) {
              try {
                const itemDate = SourceItemDateNormalize(
                  newSourceItem.datePublished,
                );
                if (!itemDate) {
                  skippedItemCount++;
                  logger.warn(
                    `Skipping item with an invalid datePublished for source ${source.id} (${source.name})`,
                    context,
                  );
                  continue;
                }
                newSourceItem.datePublished = itemDate;
                if (!lastItemDate || itemDate.getTime() > lastItemDate.getTime()) {
                  lastItemDate = itemDate;
                }
                if (
                  !baselineDate ||
                  itemDate.getTime() >= baselineDate.getTime()
                ) {
                  newSourceItem.sourceId = source.id;
                  newSourceItem.status = SourceItemStatus.unread;
                  if (!newSourceItem.info) {
                    newSourceItem.info = {};
                  }
                  if (!newSourceItem.id) {
                    newSourceItem.id = uuidv4();
                  }
                  sourceItemsToSave.push(newSourceItem);
                }
              } catch (err) {
                // One malformed item must not abort the whole fetch
                skippedItemCount++;
                logger.warn(
                  `Skipping invalid item for source ${source.id} (${source.name}): ${err.message}`,
                  context,
                );
              }
            }
            let insertedItemCount = 0;
            if (sourceItemsToSave.length > 0) {
              const addResult = await SourceItemsDataAddMany(
                context,
                source.id,
                source.userId,
                sourceItemsToSave,
              );
              insertedItemCount = addResult.inserted;
              skippedItemCount += addResult.skipped;
            }
            logger.info(
              `Source ${source.id} has ${insertedItemCount} new items (${skippedItemCount} skipped)`,
              context,
            );
            if (source.info.processorPath !== processorsFile.path) {
              logger.info(`Updating source processor`, context);
            }
            source.info.processorPath = processorsFile.path;
            source.info.dateFetched = new Date();
            source.info.lastAttemptDate = new Date();
            source.info.fetchErrorCount = 0;
            delete source.info.autoDisabled;
            delete source.info.autoDisabledDate;
            delete source.info.autoDisabledReason;
            delete source.info.retryAfterUntil;
            delete source.info.lastFetchError;
            delete source.info.lastFetchErrorDate;
            delete source.info.lastFetchErrorStatus;
            delete source.info.lastFetchErrorClass;
            source.info.itemsBaselineUrl = source.info.url;
            if (lastItemDate) {
              source.info.lastItemDate = lastItemDate;
            }
            const nextBaseline =
              baselineDate && lastItemDate
                ? baselineDate.getTime() > lastItemDate.getTime()
                  ? baselineDate
                  : lastItemDate
                : lastItemDate || baselineDate;
            if (nextBaseline) {
              source.info.itemsBaselineDate = nextBaseline;
            }
            await SourcesDataUpdate(context, source);
            processed = true;
          } else if (savedProcessor) {
            const mismatchError = new Error(
              `Processor ${processorsFile.name} did not match source ${source.id}`,
            );
            lastError = mismatchError;
            lastErrorInfo = SourceFetchErrorClassify(mismatchError);
          }
        } catch (err) {
          if (err && err.name === "FeedNotModifiedError") {
            // HTTP 304 is a successful fetch, handled after the loop.
            if (processorMatched) {
              break;
            }
            continue;
          }
          lastErrorInfo = SourceFetchErrorClassify(err);
          circuitOpen = Boolean(
            err &&
              (err.circuitOpen === true ||
                err.name === "FeedCircuitOpenError"),
          );
          lastError = err;
          // context can be undefined when the request span is not available
          context?.setAttributes({
            "feedwatcher.source.id": source.id,
            "feedwatcher.source.fetch.error.class": lastErrorInfo.errorClass,
            "feedwatcher.source.fetch.error.status":
              lastErrorInfo.status ?? undefined,
          });
          if (
            !options?.suppressFailureLog &&
            lastErrorInfo.errorClass === "unknown" &&
            !circuitOpen
          ) {
            logger.error("Error Fetching Source", err, context);
          }
          if (processorMatched) {
            break;
          }
        }
      }
    }
    if (!source.info) {
      source.info = {};
    }
    source.info.lastAttemptDate = new Date();
    if (
      !processed &&
      source.info.processorPath &&
      sourceContext.isNotModified(source.info.url)
    ) {
      // The feed answered 304: no new items, but the fetch succeeded.
      logger.info(`Source ${source.id} has 0 new items`, context);
      source.info.dateFetched = new Date();
      source.info.fetchErrorCount = 0;
      delete source.info.autoDisabled;
      delete source.info.autoDisabledDate;
      delete source.info.autoDisabledReason;
      delete source.info.retryAfterUntil;
      delete source.info.lastFetchError;
      delete source.info.lastFetchErrorDate;
      delete source.info.lastFetchErrorStatus;
      delete source.info.lastFetchErrorClass;
      await SourcesDataUpdate(context, source);
      processed = true;
    }
    if (!processed) {
      const fetchErrorCount = (Number(source.info.fetchErrorCount) || 0) + 1;
      source.info.fetchErrorCount = fetchErrorCount;
      source.info.lastFetchError = newsletterRedactText(
        lastError
          ? lastError.message
            ? lastError.message
            : String(lastError)
          : "No processor found for this source",
      );
      source.info.lastFetchErrorDate = new Date();
      source.info.lastFetchErrorStatus = lastErrorInfo
        ? lastErrorInfo.status
        : null;
      source.info.lastFetchErrorClass = lastErrorInfo
        ? lastErrorInfo.errorClass
        : "unknown";
      if (lastErrorInfo && lastErrorInfo.retryAfterSeconds) {
        source.info.retryAfterUntil = new Date(
          Date.now() +
            Math.min(
              lastErrorInfo.retryAfterSeconds * 1000,
              config.SOURCE_BACKOFF_MAX,
            ),
        );
      }
      if (
        !source.info.autoDisabled &&
        SourceShouldAutoDisable(fetchErrorCount, config.SOURCE_DISABLE_THRESHOLD)
      ) {
        source.info.autoDisabled = true;
        source.info.autoDisabledDate = new Date();
        source.info.autoDisabledReason = source.info.lastFetchError;
        logger.warn(
          `Source ${source.id} (${source.name}) auto-disabled after ${fetchErrorCount} consecutive fetch errors: ${source.info.lastFetchError}`,
          context,
        );
      }
      await SourcesDataUpdate(context, source);
      if (!options?.suppressFailureLog && !circuitOpen) {
        logger.warn(ProcessorsFetchFailureLogMessage(source, lastError), context);
      }
    } else {
      const updatedState = sourceContext.getUpdatedState();
      if (updatedState) {
        try {
          await SourcesFetchStateDataSave(context, source.id, updatedState);
        } catch (err) {
          logger.warn(
            `Failed to save fetch state for source ${source.id}: ${err.message}`,
            context,
          );
        }
      }
    }
  } finally {
    sourcesInFlight.delete(source.id);
    userProcessorInfoStatusStop(source.userId);
  }
  return {
    sourceId: source.id,
    processed,
    skipped: false,
    errorClass: processed
      ? null
      : circuitOpen
        ? "circuitOpen"
        : lastErrorInfo
          ? lastErrorInfo.errorClass
          : "noProcessor",
    status: processed || !lastErrorInfo ? null : lastErrorInfo.status,
    circuitOpen: processed ? false : circuitOpen,
  };
}

export function ProcessorsFetchFailureLogMessage(
  source: Source,
  lastError: Error,
): string {
  if (lastError) {
    return `Failed to fetch source ${source.id} (${source.name}): ${source.info?.lastFetchError || lastError.message}`;
  }
  return `No processor found for ${source.id} (${source.name})`;
}

export function ProcessorsFetchFailuresSummary(
  outcomes: ProcessorsFetchOutcome[],
): string | null {
  if (!Array.isArray(outcomes) || outcomes.length === 0) {
    return null;
  }
  let failed = 0;
  const counts = new Map<string, number>();
  for (const outcome of outcomes) {
    if (!outcome || outcome.processed || outcome.skipped) {
      continue;
    }
    failed++;
    let label: string;
    if (outcome.circuitOpen || outcome.errorClass === "circuitOpen") {
      label = "circuit open";
    } else if (!outcome.errorClass || outcome.errorClass === "noProcessor") {
      label = "no processor";
    } else if (outcome.status !== null && outcome.status !== undefined) {
      label = `${outcome.errorClass} ${outcome.status}`;
    } else {
      label = outcome.errorClass;
    }
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  if (failed === 0) {
    return null;
  }
  const parts = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => `${label}: ${count}`);
  return `Source fetch cycle summary: ${failed} failed (${parts.join(", ")})`;
}

export function ProcessorsGetUserProcessorInfo(
  context: Span,
  userId: string,
): UserProcessorInfo {
  const span = OTelTracer().startSpan(
    "ProcessorsGetUserProcessorInfo",
    context,
  );
  const result = find(userProcessorInfoStatus, { userId });
  span.end();
  return result;
}

// Private Functions

// Resolves the stored processorPath to a loaded processor file. Falls back to
// a basename match for sources migrated across processor directories.
function SourceProcessorFile(source: Source): any | null {
  const processorPath = source?.info?.processorPath;
  if (!processorPath) {
    return null;
  }
  const resolved = path.resolve(String(processorPath));
  const exact = processorsFiles.find(
    (file) => path.resolve(file.path) === resolved,
  );
  if (exact) {
    return exact;
  }
  const base = path.basename(String(processorPath));
  return processorsFiles.find((file) => path.basename(file.path) === base) || null;
}

// Item watermark for the current source URL. A URL edit resets the baseline so
// items from the new URL are not filtered against the previous URL's items.
function SourceItemBaselineDate(
  source: Source,
  lastSourceItemSaved: any,
): Date | null {
  const info = source.info || {};
  const savedBaseline = lastSourceItemSaved
    ? lastSourceItemSaved.datePublished
    : null;
  if (info.itemsBaselineUrl === info.url) {
    return info.itemsBaselineDate ? new Date(info.itemsBaselineDate) : null;
  }
  if (info.itemsBaselineUrl === undefined || info.itemsBaselineUrl === null) {
    return savedBaseline ? new Date(savedBaseline) : null;
  }
  return null;
}

// Loads a processor script. The files are CommonJS, but under ESM runtimes
// (tsx) the dynamic import exposes them only through `default`; under the
// compiled CJS build the exports are the module itself.
async function ProcessorsLoadFile(processorsFile: any): Promise<any> {
  const mod: any = await import(processorsFile.path);
  const processor = mod?.default ?? mod;
  if (!processor || typeof processor.test !== "function") {
    throw new Error(
      `Processor ${processorsFile.name} does not export test()/fetchLatest()`,
    );
  }
  return processor;
}

function userProcessorInfoStatusStart(userId: string): void {
  let userStatus = find(userProcessorInfoStatus, { userId });
  if (!userStatus) {
    userStatus = {
      userId: userId,
      status: UserProcessorInfoStatus.working,
    };
    userProcessorInfoStatus.push(userStatus);
  }
  userStatus.status = UserProcessorInfoStatus.working;
}

function userProcessorInfoStatusStop(userId: string): void {
  const userStatus = find(userProcessorInfoStatus, { userId });
  if (userStatus) {
    userStatus.status = UserProcessorInfoStatus.idle;
    userStatus.lastUpdate = new Date();
  }
}
