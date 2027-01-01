import { Span } from "@opentelemetry/sdk-trace";
import { Rules } from "../model/Rules";
import {
  DbUtilsExecSQL,
  DbUtilsQuerySQL,
} from "@devopsplaybook.io/common-utils";
import { OTelTracer } from "../OTelContext";

//
export async function RulesDataGet(
  context: Span,
  ruleId: string
): Promise<Rules> {
  const span = OTelTracer().startSpan("RulesDataGet", context);
  try {
    const rulesRaw = await DbUtilsQuerySQL(
      span,
      "SELECT * FROM rules WHERE id = ?",
      [ruleId]
    );
    let rules: Rules = new Rules();
    if (rulesRaw.length > 0) {
      rules = fromRaw(rulesRaw[0]);
    }
    return rules;
  } finally {
    span.end();
  }
}

export async function RulesDataListForUser(
  context: Span,
  userId: string
): Promise<Rules> {
  const span = OTelTracer().startSpan("RulesDataListForUser", context);
  try {
    const rulesRaw = await DbUtilsQuerySQL(
      span,
      `SELECT * FROM rules WHERE userId = ?`,
      [userId]
    );
    let rules = new Rules();
    rules.userId = userId;
    for (const userRules of rulesRaw) {
      rules = fromRaw(userRules);
    }
    return rules;
  } finally {
    span.end();
  }
}

export async function RulesDataListAll(context: Span): Promise<Rules[]> {
  const span = OTelTracer().startSpan("RulesDataListAll", context);
  try {
    const rulesRaw = await DbUtilsQuerySQL(span, `SELECT * FROM rules`);
    const rules = [];
    for (const userRules of rulesRaw) {
      rules.push(fromRaw(userRules));
    }
    return rules;
  } finally {
    span.end();
  }
}

export async function RulesDataUpdate(
  context: Span,
  rules: Rules
): Promise<void> {
  const span = OTelTracer().startSpan("RulesDataUpdate", context);
  try {
    await DbUtilsExecSQL(
      span,
      "INSERT INTO rules (id,userId,info) VALUES (?,?,?) " +
        "ON CONFLICT(userId) DO UPDATE SET id = excluded.id, info = excluded.info",
      [rules.id, rules.userId, JSON.stringify(rules.info)]
    );
  } finally {
    span.end();
  }
}

function fromRaw(rulesRaw: any): Rules {
  const rules = new Rules();
  rules.id = rulesRaw.id;
  rules.userId = rulesRaw.userId;
  rules.info = JSON.parse(rulesRaw.info);
  return rules;
}
