import { StandardMeter, StandardTracer } from "@devopsplaybook.io/otel-utils";
import {
  AuthSessionPolicyLog,
  DbUtilsSetOTel,
  DbUtilsInit,
  LoginCodesRoutes,
} from "@devopsplaybook.io/common-utils";
import { StandardTracerFastifyRegisterHooks } from "@devopsplaybook.io/otel-utils-fastify";
import cors from "@fastify/cors";
import fastifyMultipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import * as path from "path";
import { ConfigGet } from "./Config";
import { ConfigWatcherStart } from "./ConfigWatcher";
import { ProxyTrustParse, TrustProxySetting } from "./ProxyTrust";
import {
  OTelLogger,
  OTelSetMeter,
  OTelSetTracer,
  OTelTracer,
} from "./OTelContext";
import { ProcessorsInit } from "./procesors/Processors";
import { ProcessorsRoutes } from "./procesors/ProcessorsRoutes";
import { SecurityHeadersRegister } from "./SecurityHeaders";
import { NotificationsInit } from "./notifications/Notifications";
import { PushRoutes } from "./notifications/PushRoutes";
import {
  PushSenderGetPublicKey,
  PushSenderIsEnabled,
} from "./notifications/PushSender";
import { RulesRoutes } from "./rules/RulesRoutes";
import { SourcesSchedulerInit } from "./sources/SourcesScheduler";
import { ItemsRoutes } from "./sources/ItemsRoutes";
import { ListsItemsRoutes } from "./sources/ListsItemsRoutes";
import { SourcesIdRoutes } from "./sources/SourcesIdRoutes";
import { SourcesImportRoutes } from "./sources/SourcesImportRoutes";
import { SourcesLabelsRoutes } from "./sources/SourcesLabelsRoutes";
import { NewsletterRoutes } from "./sources/NewsletterRoutes";
import { NewsletterBackfillProviders } from "./sources/NewsletterProvider";
import { SourcesRoutes } from "./sources/SourcesRoutes";
import { SummaryInit } from "./summary/Summary";
import { SummaryRoutes } from "./summary/SummaryRoutes";
import { AuthInit } from "./users/Auth";
import { LoginCodesBuildRoutesOptions } from "./users/LoginCodes";
import { UsersRoutes } from "./users/UsersRoutes";

const logger = OTelLogger().createModuleLogger("app");

// Proxy trust is security-sensitive: an invalid value must stop the boot
// rather than silently fall back to a possibly weaker/stronger setting.
function proxyTrustOrExit(raw: unknown): TrustProxySetting {
  try {
    return ProxyTrustParse(raw);
  } catch (err) {
    logger.error(`Invalid TRUST_PROXY configuration: ${err.message}`);
    process.exit(1);
  }
}

logger.info("====== Starting FeedWatcher Server ======");

// Last-resort net: an unhandled rejection must never take the whole service
// (and every user's feeds) down. Log it and keep serving.
process.on("unhandledRejection", (reason: any) => {
  logger.error(
    `Unhandled promise rejection: ${reason?.message ?? reason}`,
    reason instanceof Error ? reason : undefined,
  );
});

Promise.resolve().then(async () => {
  //
  const config = ConfigGet();
  await config.reload((msg) => logger.info(msg));
  const proxyTrust = proxyTrustOrExit(config.TRUST_PROXY);
  logger.info(`Proxy trust: ${proxyTrust.description}`);
  AuthSessionPolicyLog(config, {
    app: "feedwatcher",
    logger: (message: string) => logger.info(message),
  });
  ConfigWatcherStart(config);

  OTelSetTracer(new StandardTracer(config));
  OTelSetMeter(new StandardMeter(config));
  OTelLogger().initOTel(config);

  DbUtilsSetOTel(OTelTracer(), OTelLogger());

  const span = OTelTracer().startSpan("init");

  await DbUtilsInit(span, config, `${__dirname}/../sql`);
  await AuthInit(span, config);
  await ProcessorsInit(span, config);
  // Tag legacy newsletter sources reachable on the configured origin before
  // the scheduler runs; the catalogue-backed pass follows once startup is done.
  await NewsletterBackfillProviders(span, { useCatalogue: false }).catch(
    (err) =>
      logger.warn(
        `Newsletter provider backfill skipped: ${err?.message ?? err}`,
        span,
      ),
  );
  await NotificationsInit(span, config);
  await SummaryInit(span, config);
  await SourcesSchedulerInit(span, config);

  span.end();

  const backfillSpan = OTelTracer().startSpan("NewsletterProviderBackfill");
  NewsletterBackfillProviders(backfillSpan, { useCatalogue: true })
    .catch((err) =>
      logger.warn(`Newsletter provider backfill skipped: ${err?.message ?? err}`),
    )
    .finally(() => backfillSpan.end());

  // API

  const fastify = Fastify({ trustProxy: proxyTrust.trustProxy });

  SecurityHeadersRegister(fastify);

  if (config.CORS_POLICY_ORIGIN) {
    fastify.register(cors, {
      origin: config.CORS_POLICY_ORIGIN,
      methods: "GET,PUT,POST,DELETE",
    });
  }
  fastify.register(fastifyMultipart);

  StandardTracerFastifyRegisterHooks(fastify, OTelTracer(), OTelLogger(), {
    ignoreList: ["GET-/api/status"],
  });

  fastify.register(new UsersRoutes().getRoutes, {
    prefix: "/api/users",
  });
  // Cross-device "login with a code". Read at boot: enabling/disabling needs a
  // restart; when off the routes do not exist at all.
  if (config.LOGIN_CODE_ENABLED) {
    fastify.register(
      async (instance) => {
        await LoginCodesRoutes(instance, LoginCodesBuildRoutesOptions(config));
      },
      { prefix: "/api/users/login-codes" },
    );
  }
  fastify.register(new SourcesRoutes().getRoutes, {
    prefix: "/api/sources",
  });
  // Registered before the "/api/sources/:sourceId" routes so the static
  // newsletter paths always win over the parameterised source route.
  fastify.register(new NewsletterRoutes().getRoutes, {
    prefix: "/api/sources/newsletter",
  });
  fastify.register(new ItemsRoutes().getRoutes, {
    prefix: "/api/items",
  });
  fastify.register(new SourcesIdRoutes().getRoutes, {
    prefix: "/api/sources/:sourceId",
  });
  fastify.register(new SourcesLabelsRoutes().getRoutes, {
    prefix: "/api/sources/labels",
  });
  fastify.register(new SourcesImportRoutes().getRoutes, {
    prefix: "/api/sources/import",
  });
  fastify.register(new ListsItemsRoutes().getRoutes, {
    prefix: "/api/lists",
  });
  fastify.register(new ProcessorsRoutes().getRoutes, {
    prefix: "/api/processors",
  });
  fastify.register(new RulesRoutes().getRoutes, {
    prefix: "/api/rules",
  });
  fastify.register(new SummaryRoutes().getRoutes, {
    prefix: "/api/summary",
  });
  fastify.register(new PushRoutes().getRoutes, {
    prefix: "/api/push",
  });
  fastify.get("/api/status", async () => {
    return {
      started: true,
      podcastSearchEnabled: !!(
        config.PODCAST_INDEX_API_KEY && config.PODCAST_INDEX_API_SECRET
      ),
      notificationsEnabled: PushSenderIsEnabled(),
      vapidPublicKey: PushSenderGetPublicKey(),
      newsletterEnabled: !!String(config.NEWSLETTER_URL ?? "").trim(),
    };
  });

  fastify.register(fastifyStatic, {
    root: path.join(__dirname, "../web"),
    prefix: "/",
    wildcard: false,
  });

  fastify.setNotFoundHandler((request, reply) => {
    if (
      request.raw.url &&
      !request.raw.url.startsWith("/api/") &&
      !path.extname(request.raw.url)
    ) {
      return reply.sendFile("index.html");
    }
    reply.status(404).send({ error: "Not Found" });
  });

  fastify.listen({ port: config.API_PORT, host: "0.0.0.0" }, (err) => {
    if (err) {
      logger.error("Error Starting API", err);
      process.exit(1);
    }
    logger.info("API Listening");
  });
});
