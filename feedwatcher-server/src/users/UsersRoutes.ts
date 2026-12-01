import { FastifyInstance, RequestGenericInterface } from "fastify";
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
        if (!req.body.name) {
          return res.status(400).send({ error: "Missing: Name" });
        }
        if (!req.body.password) {
          return res.status(400).send({ error: "Missing: Password" });
        }
        if (loginRateLimiter.isRateLimited(req.body.name)) {
          return res.status(429).send({ error: "Too Many Requests" });
        }
        user = await UsersDataGetByName(OTelRequestSpan(req), req.body.name);
        if (!user) {
          loginRateLimiter.recordFailure(req.body.name);
          return res.status(403).send({ error: "Authentication Failed" });
        } else if (
          await UserPasswordCheckPassword(
            OTelRequestSpan(req),
            user,
            req.body.password
          )
        ) {
          loginRateLimiter.clear(req.body.name);
          return res
            .status(201)
            .send({ success: true, token: await AuthGenerateJWT(user) });
        } else {
          loginRateLimiter.recordFailure(req.body.name);
          return res.status(403).send({ error: "Authentication Failed" });
        }
      }
    );

    interface PostUser extends RequestGenericInterface {
      Body: {
        name: string;
        password: string;
      };
    }
    fastify.post<PostUser>("/", async (req, res) => {
      if (!req.body.name) {
        return res.status(400).send({ error: "Missing: Name" });
      }
      if (!req.body.password) {
        return res.status(400).send({ error: "Missing: Password" });
      }
      // Account creation is bootstrap-only: it is allowed while the user
      // base is empty (first run). Afterwards, users are created by the
      // operator directly in the database.
      const user = new User();
      user.name = req.body.name;
      const created = await DbUtilsWithLock("users_bootstrap", async () => {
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
      });
      if (created === false) {
        return res.status(403).send({ error: "Access Denied" });
      }
      if (created === "duplicate") {
        return res.status(400).send({ error: "Username Already Exists" });
      }
      res.status(201).send({});
    });

    interface PutNewPassword extends RequestGenericInterface {
      Body: {
        password: string;
        passwordOld: string;
      };
    }
    fastify.put<PutNewPassword>("/password", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(403).send({ error: "Access Denied" });
      }
      const user = await UsersDataGet(OTelRequestSpan(req), userSession.userId);
      if (!req.body.password) {
        return res.status(400).send({ error: "Missing: Password" });
      }
      if (
        !(await UserPasswordCheckPassword(
          OTelRequestSpan(req),
          user,
          req.body.passwordOld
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
    });

    fastify.get("/settings", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(403).send({ error: "Access Denied" });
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
    fastify.put<PutSettings>("/settings", async (req, res) => {
      const userSession = await AuthGetUserSession(req);
      if (!userSession.isAuthenticated) {
        return res.status(403).send({ error: "Access Denied" });
      }
      const user = await UsersDataGet(OTelRequestSpan(req), userSession.userId);
      if (!user) {
        return res.status(403).send({ error: "Access Denied" });
      }
      if (!req.body || typeof req.body.settings !== "object") {
        return res.status(400).send({ error: "Missing: Settings" });
      }
      const input = req.body.settings;
      const notifications = input.notifications;
      if (
        notifications !== undefined &&
        notifications !== null &&
        typeof notifications !== "object"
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
    });
  }
}
