import { AuthGetUserSession } from "./Auth";

// Sends the standard 403 response and returns null when the request has no
// valid session; otherwise returns the authenticated user id.
export async function RequireAuthenticatedUser(
  req: any,
  res: any,
): Promise<{ userId: string } | null> {
  const userSession = await AuthGetUserSession(req);
  if (!userSession.isAuthenticated) {
    res.status(403).send({ error: "Access Denied" });
    return null;
  }
  return { userId: userSession.userId };
}
