import { DbUtilsWithLock } from "@devopsplaybook.io/common-utils";
import { KeyedLockRun } from "../utils-std-ts/KeyedLock";

// All source-creation and URL re-point paths for one user serialize here.
function SourcesUserLockName(userId: string): string {
  return `sources-user-${userId}`;
}

// DbUtilsWithLock only takes a real advisory lock on Postgres; the deployed
// backend is SQLite, where it just runs the callback. KeyedLockRun is the
// in-process mutex that actually serializes the duplicate check and the
// insert/re-point, so both are composed behind one helper.
export async function SourcesWithUserLock<T>(
  userId: string,
  callback: () => Promise<T>,
): Promise<T> {
  const name = SourcesUserLockName(userId);
  return DbUtilsWithLock(name as any, () => KeyedLockRun(name, callback));
}
