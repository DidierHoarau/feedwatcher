import { FastifyInstance } from "fastify";
import {
  SourcesDataListCountsForUser,
  SourcesDataListCountsSavedForUser,
} from "./SourcesData";
import { SourceLabelsDataListForUser } from "./SourceLabelsData";
import { RequireAuthenticatedUser } from "../users/AuthRoute";
import { OTelRequestSpan } from "../OTelContext";
import { SourceHealthForInfo } from "./SourceHealth";

export class SourcesLabelsRoutes {
  //
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    //
    fastify.get("/", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const sourceLabels = await SourceLabelsDataListForUser(
        OTelRequestSpan(req),
        userSession.userId
      );
      for (const sourceLabel of sourceLabels as any[]) {
        sourceLabel.sourceInfo.health = SourceHealthForInfo(
          sourceLabel.sourceInfo,
        );
      }
      return res.status(200).send({ sourceLabels });
    });

    fastify.get("/counts/unread", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const counts = await SourcesDataListCountsForUser(
        OTelRequestSpan(req),
        userSession.userId
      );
      return res.status(200).send({ counts });
    });

    fastify.get("/counts/saved", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const counts = await SourcesDataListCountsSavedForUser(
        OTelRequestSpan(req),
        userSession.userId
      );
      return res.status(200).send({ counts });
    });
  }
}
