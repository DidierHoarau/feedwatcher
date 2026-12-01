import { ConfigBase } from "@devopsplaybook.io/common-utils";

let configInstance: Config = null;

// Shared configuration instance: created once at startup, reloaded by the
// config file watcher in App.ts. Routes must use this instance instead of
// re-reading config.json per request.
export function ConfigGet(): Config {
  if (!configInstance) {
    configInstance = new Config();
  }
  return configInstance;
}

export class Config extends ConfigBase {
  // Override the base-class random default so we can detect whether a real
  // value was provided via config file or environment variable.
  public JWT_KEY = "";
  public SOURCE_FETCH_FREQUENCY = 30 * 60 * 1000;
  public SOURCE_STALE_THRESHOLD = 365 * 24 * 60 * 60 * 1000;
  public SOURCE_ERROR_THRESHOLD = 5;
  public SOURCE_BACKOFF_MAX = 24 * 60 * 60 * 1000;
  public SOURCE_DISABLE_THRESHOLD = 10;
  public SOURCE_ALLOW_PRIVATE_NETWORK = false;
  // Reverse-proxy trust: "false" (default), "true" (trust the immediate proxy)
  // or a comma-separated list of trusted IPs/CIDRs. Parsed by ProxyTrustParse.
  public TRUST_PROXY = "false";
  public PROCESSORS_SYSTEM = "processors-system";
  public PROCESSORS_USER = "processors-user";
  public LLM_API_KEY = "";
  public LLM_API_URL = "https://api.deepseek.com/chat/completions";
  public LLM_MODEL = "deepseek-chat";
  public SUMMARY_SCHEDULE_CRON = "0 0 * * *";
  public PROCESSOR_CONCURRENCY = 2;
  public PODCAST_INDEX_API_KEY = "";
  public PODCAST_INDEX_API_SECRET = "";
  public NEWSLETTER_URL = "";
  public NEWSLETTER_AUTH_USERNAME = "feedwatcher";
  public NEWSLETTER_AUTH_PASSWORD = "";
  public VAPID_PUBLIC_KEY = "";
  public VAPID_PRIVATE_KEY = "";
  public VAPID_SUBJECT = "";
  // Session policy: a token lives 30 days and the absolute session (from the
  // first login) is capped at 90 days. Both fields are inherited from
  // ConfigBase; they are re-declared here and re-registered below so the
  // values also survive a common-utils downgrade (whose ConfigBase captured
  // its 1-hour default in the base constructor).
  public JWT_VALIDITY_DURATION = 2592000;
  public JWT_SESSION_MAX_DURATION = 7776000;

  constructor() {
    super("feedwatcher-server");
    this.addConfigField({ field: "JWT_KEY", sensitive: true });
    this.addConfigField({ field: "SOURCE_FETCH_FREQUENCY" });
    this.addConfigField({ field: "SOURCE_STALE_THRESHOLD" });
    this.addConfigField({ field: "SOURCE_ERROR_THRESHOLD" });
    this.addConfigField({ field: "SOURCE_BACKOFF_MAX" });
    this.addConfigField({ field: "SOURCE_DISABLE_THRESHOLD" });
    this.addConfigField({ field: "SOURCE_ALLOW_PRIVATE_NETWORK" });
    this.addConfigField({ field: "TRUST_PROXY" });
    this.addConfigField({ field: "PROCESSORS_SYSTEM" });
    this.addConfigField({ field: "PROCESSORS_USER" });
    this.addConfigField({ field: "LLM_API_KEY", sensitive: true });
    this.addConfigField({ field: "LLM_API_URL" });
    this.addConfigField({ field: "LLM_MODEL" });
    this.addConfigField({ field: "SUMMARY_SCHEDULE_CRON" });
    this.addConfigField({ field: "PROCESSOR_CONCURRENCY" });
    this.addConfigField({ field: "PODCAST_INDEX_API_KEY" });
    this.addConfigField({ field: "PODCAST_INDEX_API_SECRET", sensitive: true });
    this.addConfigField({ field: "NEWSLETTER_URL" });
    this.addConfigField({ field: "NEWSLETTER_AUTH_USERNAME" });
    this.addConfigField({ field: "NEWSLETTER_AUTH_PASSWORD", sensitive: true });
    this.addConfigField({ field: "VAPID_PUBLIC_KEY" });
    this.addConfigField({ field: "VAPID_PRIVATE_KEY", sensitive: true });
    this.addConfigField({ field: "VAPID_SUBJECT" });
    this.addConfigField({ field: "JWT_VALIDITY_DURATION" });
    this.addConfigField({ field: "JWT_SESSION_MAX_DURATION" });
  }
}
