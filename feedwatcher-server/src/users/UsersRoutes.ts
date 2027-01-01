import { FastifyInstance, RequestGenericInterface } from "fastify";
import { RequireAuthenticatedUser } from "./AuthRoute";
import rateLimit from "@fastify/rate-limit";
import { DbUtilsWithLock } from "@devopsplaybook.io/common-utils";
import { User } from "../model/User";
import { OTelRequestSpan } from "../OTelContext";
import { UserSettingsFromJson } from "./UserSettings";
import {
  AuthGenerateJWT,
  AuthGetSessionStartedAt,
  AuthGetUserSession,
} from "./Auth";
import {
  UserPasswordCheckPassword,
  UserPasswordSetPassword,
} from "./UserPassword";
import {
  UsersDataAdd,
  UsersDataGet,
  UsersDataGetByName,
  UsersDataList,
  UsersDataUpdate,
  UsersDataUpdateSettings,
} from "./UsersData";
import { loginRateLimiter } from "./LoginRateLimiter";
import { KeyedLockRun } from "../utils-std-ts/KeyedLock";

const userBootstrapBodySchema = {
  type: "object",
  required: ["name", "password"],
  properties: {
    name: { type: "string", minLength: 1 },
    password: { type: "string", minLength: 1 },
  },
};

const userPasswordBodySchema = {
  type: "object",
  required: ["password"],
  properties: {
    password: { type: "string", minLength: 1 },
    passwordOld: { type: "string" },
  },
};

const userSettingsBodySchema = {
  type: "object",
  required: ["settings"],
  properties: {
    settings: { type: "object" },
  },
};

export class UsersRoutes {
  //
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    //
    await fastify.register(rateLimit, { global: false });

    fastify.get("/status/initialization", async (req, res) => {
      if ((await UsersDataList(OTelRequestSpan(req))).length === 0) {
        res.status(201).send({ initialized: false });
      } else {
        res.status(201).send({ initialized: true });
      }
    });

    interface PostSession extends RequestGenericInterface {
      Body: {
        name: string;
        password: string;
      };
    }
    fastify.post<PostSession>(
      "/session",
      {
        config: {
          rateLimit: { max: 10, timeWindow: "1 minute" },
        },
      },
      async (req, res) => {
        let user: User;
        // From token
        const userSession = await AuthGetUserSession(req);
        if (userSession.isAuthenticated) {
          user = await UsersDataGet(OTelRequestSpan(req), userSession.userId);
          if (!user) {
            return res.status(401).send({ error: "Authentication Failed" });
          }
          return res.status(201).send({
            success: true,
            token: await AuthGenerateJWT(user, AuthGetSessionStartedAt(req)),
          });
        }

        // From User/Pass
        const body: any = req.body ?? {};
        if (typeof body.name !== "string" || !body.name) {
          return res.status(400).send({ error: "Missing: Name" });
        }
        if (typeof body.password !== "string" || !body.password) {
          return res.status(400).send({ error: "Missing: Password" });
        }
        if (loginRateLimiter.isRateLimited(body.name)) {
          return res.status(429).send({ error: "Too Many Requests" });
        }
        user = await UsersDataGetByName(OTelRequestSpan(req), body.name);
        if (!user) {
          loginRateLimiter.recordFailure(body.name);
          return res.status(403).send({ error: "Authentication Failed" });
        } else if (
          await UserPasswordCheckPassword(
            OTelRequestSpan(req),
            user,
            body.password
          )
        ) {
          loginRateLimiter.clear(body.name);
          return res
            .status(201)
            .send({ success: true, token: await AuthGenerateJWT(user) });
        } else {
          loginRateLimiter.recordFailure(body.name);
          return res.status(403).send({ error: "Authentication Failed" });
        }
      }
    );

    fastify.post("/session/refresh", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const user = await UsersDataGet(OTelRequestSpan(req), userSession.userId);
      if (!user) {
        return res.status(401).send({ error: "Authentication Failed" });
      }
      return res.status(201).send({
        success: true,
        token: await AuthGenerateJWT(user, AuthGetSessionStartedAt(req)),
      });
    });

    interface PostUser extends RequestGenericInterface {
      Body: {
        name: string;
        password: string;
      };
    }
    fastify.post<PostUser>(
      "/",
      { schema: { body: userBootstrapBodySchema } },
      async (req, res) => {
        if (!req.body?.name) {
          return res.status(400).send({ error: "Missing: Name" });
        }
        if (!req.body?.password) {
          return res.status(400).send({ error: "Missing: Password" });
        }
        // Account creation is bootstrap-only: it is allowed while the user
        // base is empty (first run). Afterwards, users are created by the
        // operator directly in the database.
        const user = new User();
        user.name = req.body.name;
        const created = await DbUtilsWithLock("users_bootstrap", async () =>
          KeyedLockRun("users-bootstrap", async () => {
            if ((await UsersDataList(OTelRequestSpan(req))).length > 0) {
              return false;
            }
            if (await UsersDataGetByName(OTelRequestSpan(req), req.body.name)) {
              return "duplicate";
            }
            await UserPasswordSetPassword(
              OTelRequestSpan(req),
              user,
              req.body.password
            );
            await UsersDataAdd(OTelRequestSpan(req), user);
            return true;
          }),
        );
        if (created === false) {
          return res.status(403).send({ error: "Access Denied" });
        }
        if (created === "duplicate") {
          return res.status(400).send({ error: "Username Already Exists" });
        }
        res.status(201).send({});
      },
    );

    interface PutNewPassword extends RequestGenericInterface {
      Body: {
        password: string;
        passwordOld: string;
      };
    }
    fastify.put<PutNewPassword>(
      "/password",
      { schema: { body: userPasswordBodySchema } },
      async (req, res) => {
        const userSession = await RequireAuthenticatedUser(req, res);
        if (!userSession) {
          return;
        }
        const user = await UsersDataGet(
          OTelRequestSpan(req),
          userSession.userId
        );
        if (!user) {
          return res.status(403).send({ error: "Access Denied" });
        }
        if (!req.body?.password) {
          return res.status(400).send({ error: "Missing: Password" });
        }
        const passwordOld = req.body.passwordOld;
        if (
          typeof passwordOld !== "string" ||
          !(await UserPasswordCheckPassword(
            OTelRequestSpan(req),
            user,
            passwordOld
          ))
        ) {
          return res.status(403).send({ error: "Old Password Wrong" });
        }
        await UserPasswordSetPassword(
          OTelRequestSpan(req),
          user,
          req.body.password
        );
        user.tokenVersion = (Number(user.tokenVersion) || 0) + 1;
        await UsersDataUpdate(OTelRequestSpan(req), user);
        // Every previously issued token is now revoked; hand the acting browser
        // a fresh one so it is not logged out of the current session.
        res.status(201).send({
          token: await AuthGenerateJWT(user, AuthGetSessionStartedAt(req)),
        });
      },
    );

    fastify.get("/settings", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const user = await UsersDataGet(OTelRequestSpan(req), userSession.userId);
      if (!user) {
        return res.status(403).send({ error: "Access Denied" });
      }
      return res.status(201).send({ settings: user.settings });
    });

    interface PutSettings extends RequestGenericInterface {
      Body: {
        settings: any;
      };
    }
    fastify.put<PutSettings>(
      "/settings",
      { schema: { body: userSettingsBodySchema } },
      async (req, res) => {
        const userSession = await RequireAuthenticatedUser(req, res);
        if (!userSession) {
          return;
        }
        const user = await UsersDataGet(
          OTelRequestSpan(req),
          userSession.userId
        );
        if (!user) {
          return res.status(403).send({ error: "Access Denied" });
        }
        if (
          !req.body ||
          typeof req.body.settings !== "object" ||
          req.body.settings === null ||
          Array.isArray(req.body.settings)
        ) {
          return res.status(400).send({ error: "Missing: Settings" });
        }
        const input = req.body.settings;
        const notifications = input.notifications;
        if (
          notifications !== undefined &&
          notifications !== null &&
          (typeof notifications !== "object" ||
            Array.isArray(notifications))
        ) {
          return res.status(400).send({ error: "Invalid: Settings" });
        }
        if (
          notifications &&
          notifications.newItems !== undefined &&
          notifications.newItems !== "off" &&
          notifications.newItems !== "all" &&
          notifications.newItems !== "labels"
        ) {
          return res.status(400).send({ error: "Invalid: Settings" });
        }
        if (
          input.summaryPrompt !== undefined &&
          typeof input.summaryPrompt !== "string"
        ) {
          return res.status(400).send({ error: "Invalid: Settings" });
        }
        if (input.newsletter !== undefined) {
          const newsletter = input.newsletter;
          if (
            !newsletter ||
            typeof newsletter !== "object" ||
            Array.isArray(newsletter)
          ) {
            return res.status(400).send({ error: "Invalid: Settings" });
          }
          if (
            newsletter.ignoredFeedIds !== undefined &&
            !Array.isArray(newsletter.ignoredFeedIds)
          ) {
            return res.status(400).send({ error: "Invalid: Settings" });
          }
        }
        await UsersDataUpdateSettings(
          OTelRequestSpan(req),
          userSession.userId,
          UserSettingsFromJson(input)
        );
        res.status(201).send({});
      },
    );
  }
}
