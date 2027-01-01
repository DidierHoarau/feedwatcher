import { FastifyInstance, RequestGenericInterface } from "fastify";
import { ListItem } from "../model/ListItem";
import { OTelRequestSpan } from "../OTelContext";
import { RequireAuthenticatedUser } from "../users/AuthRoute";
import {
  ListsItemsDataAdd,
  ListsItemsDataDeleteForUser,
  ListsItemsDataGetItemForUser,
} from "./ListsItemsData";
import { SourceItemsDataGetForUser } from "./SourceItemsData";

export class ListsItemsRoutes {
  //
  public async getRoutes(fastify: FastifyInstance): Promise<void> {
    //
    interface GetListItemsIdRequest extends RequestGenericInterface {
      Params: {
        itemId: string;
      };
    }
    fastify.get<GetListItemsIdRequest>("/items/:itemId", async (req, res) => {
      const userSession = await RequireAuthenticatedUser(req, res);
      if (!userSession) {
        return;
      }
      const sourceItem = await ListsItemsDataGetItemForUser(
        OTelRequestSpan(req),
        req.params.itemId,
        userSession.userId
      );
      return res.status(200).send(sourceItem || {});
    });

    interface PutListItemRequest extends RequestGenericInterface {
      Body: {
        itemId: string;
      };
    }
    const putListItemBodySchema = {
      type: "object",
      required: ["itemId"],
      properties: {
        itemId: { type: "string", minLength: 1 },
      },
    };
    fastify.put<PutListItemRequest>(
      "/items",
      { schema: { body: putListItemBodySchema } },
      async (req, res) => {
        const userSession = await RequireAuthenticatedUser(req, res);
        if (!userSession) {
          return;
        }
        const itemId = req.body?.itemId;
        if (!itemId) {
          return res.status(400).send({ error: "Missing Parameter: itemId" });
        }
        // Only items of the caller's own sources can be bookmarked: otherwise
        // any user who learns an item UUID could read its title and content.
        const sourceItem = await SourceItemsDataGetForUser(
          OTelRequestSpan(req),
          itemId,
          userSession.userId
        );
        if (!sourceItem) {
          return res.status(404).send({ error: "Item Not Found" });
        }
        const listItem = new ListItem();
        listItem.itemId = itemId;
        listItem.userId = userSession.userId;
        listItem.info.dateAdded = new Date();
        await ListsItemsDataAdd(OTelRequestSpan(req), listItem);
        return res.status(200).send({});
      },
    );

    interface DeleteListNameItemsRequest extends RequestGenericInterface {
      Params: {
        itemId: string;
      };
    }
    fastify.delete<DeleteListNameItemsRequest>(
      "/items/:itemId",
      async (req, res) => {
        const userSession = await RequireAuthenticatedUser(req, res);
        if (!userSession) {
          return;
        }
        await ListsItemsDataDeleteForUser(
          OTelRequestSpan(req),
          req.params.itemId,
          userSession.userId
        );
        return res.status(204).send();
      }
    );
  }
}
