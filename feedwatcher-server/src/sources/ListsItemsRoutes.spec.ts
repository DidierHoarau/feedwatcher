import Fastify, { FastifyInstance } from "fastify";
import { SourceItem } from "../model/SourceItem";
import { ListsItemsRoutes } from "./ListsItemsRoutes";
import {
  ListsItemsDataAdd,
  ListsItemsDataDeleteForUser,
  ListsItemsDataGetItemForUser,
} from "./ListsItemsData";
import { SourceItemsDataGetForUser } from "./SourceItemsData";
import { AuthGetUserSession } from "../users/Auth";

jest.mock("../OTelContext", () => ({
  OTelRequestSpan: jest.fn(() => ({})),
}));

jest.mock("../users/Auth", () => ({
  AuthGetUserSession: jest.fn(),
}));

jest.mock("./ListsItemsData", () => ({
  ListsItemsDataAdd: jest.fn(),
  ListsItemsDataDeleteForUser: jest.fn(),
  ListsItemsDataGetItemForUser: jest.fn(),
}));

jest.mock("./SourceItemsData", () => ({
  SourceItemsDataGetForUser: jest.fn(),
}));

describe("ListsItemsRoutes", () => {
  let fastify: FastifyInstance;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.mocked(AuthGetUserSession).mockResolvedValue({
      isAuthenticated: true,
      userId: "user-1",
    });
    jest
      .mocked(SourceItemsDataGetForUser)
      .mockResolvedValue(new SourceItem());
    jest.mocked(ListsItemsDataAdd).mockResolvedValue(undefined);
    fastify = Fastify();
    await new ListsItemsRoutes().getRoutes(fastify);
  });

  afterEach(async () => {
    await fastify.close();
  });

  test("waits for a bookmark save before returning and exposes it in the status lookup", async () => {
    let finishSave: () => void;
    let signalSaveStarted: () => void;
    const saveStarted = new Promise<void>((resolve) => {
      signalSaveStarted = resolve;
    });
    let isSaved = false;
    jest.mocked(ListsItemsDataAdd).mockImplementation(async () => {
      signalSaveStarted();
      await new Promise<void>((resolve) => {
        finishSave = resolve;
      });
      isSaved = true;
    });
    jest.mocked(ListsItemsDataGetItemForUser).mockImplementation(async () =>
      isSaved ? new SourceItem() : null
    );

    const responsePromise = fastify.inject({
      method: "PUT",
      url: "/items",
      payload: { itemId: "item-1" },
    });
    await saveStarted;

    const resultBeforeSaveCompletes = await Promise.race([
      responsePromise.then(() => "response"),
      new Promise<string>((resolve) =>
        setImmediate(() => resolve("pending"))
      ),
    ]);
    expect(resultBeforeSaveCompletes).toBe("pending");

    finishSave();
    const saveResponse = await responsePromise;
    expect(saveResponse.statusCode).toBe(200);

    const statusResponse = await fastify.inject({
      method: "GET",
      url: "/items/item-1",
    });
    expect(statusResponse.statusCode).toBe(200);
    expect(JSON.parse(statusResponse.body)).toEqual(
      expect.objectContaining({ id: expect.any(String) })
    );
  });

  test("rejects bookmarking an item of another user's source with 404", async () => {
    jest.mocked(SourceItemsDataGetForUser).mockResolvedValue(null);

    const response = await fastify.inject({
      method: "PUT",
      url: "/items",
      payload: { itemId: "item-of-user-2" },
    });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "Item Not Found" });
    expect(SourceItemsDataGetForUser).toHaveBeenCalledWith(
      expect.anything(),
      "item-of-user-2",
      "user-1"
    );
    expect(ListsItemsDataAdd).not.toHaveBeenCalled();
  });

  test("rejects an empty body on PUT /items with 400 and writes nothing (M7)", async () => {
    const response = await fastify.inject({
      method: "PUT",
      url: "/items",
    });

    expect(response.statusCode).toBe(400);
    expect(ListsItemsDataAdd).not.toHaveBeenCalled();
  });

  test("rejects an empty itemId on PUT /items with 400 and writes nothing (M7)", async () => {
    const response = await fastify.inject({
      method: "PUT",
      url: "/items",
      payload: { itemId: "" },
    });

    expect(response.statusCode).toBe(400);
    expect(ListsItemsDataAdd).not.toHaveBeenCalled();
  });

  test("bookmarks an item owned by the caller", async () => {
    const response = await fastify.inject({
      method: "PUT",
      url: "/items",
      payload: { itemId: "item-1" },
    });

    expect(response.statusCode).toBe(200);
    expect(ListsItemsDataAdd).toHaveBeenCalledTimes(1);
    expect(jest.mocked(ListsItemsDataAdd).mock.calls[0][1]).toEqual(
      expect.objectContaining({ itemId: "item-1", userId: "user-1" })
    );
  });

  test("waits for a bookmark delete before returning", async () => {
    let finishDelete: () => void;
    let signalDeleteStarted: () => void;
    const deleteStarted = new Promise<void>((resolve) => {
      signalDeleteStarted = resolve;
    });
    jest.mocked(ListsItemsDataDeleteForUser).mockImplementation(async () => {
      signalDeleteStarted();
      await new Promise<void>((resolve) => {
        finishDelete = resolve;
      });
    });

    const responsePromise = fastify.inject({
      method: "DELETE",
      url: "/items/item-1",
    });
    await deleteStarted;

    const resultBeforeDeleteCompletes = await Promise.race([
      responsePromise.then(() => "response"),
      new Promise<string>((resolve) =>
        setImmediate(() => resolve("pending"))
      ),
    ]);
    expect(resultBeforeDeleteCompletes).toBe("pending");

    finishDelete();
    const response = await responsePromise;
    expect(response.statusCode).toBe(204);
  });
});
