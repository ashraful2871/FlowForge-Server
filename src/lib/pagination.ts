import z from "zod";
import { AppError } from "./errors";

export const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(100).optional(),
});

export type Page<T> = { data: T[]; nextCursor: string | null };

type CursorKey = { createdAt: Date; id: string };

export const invalidCursorError = (): AppError =>
  new AppError(400, "INVALID_CURSOR", "The page cursor is invalid");

export const encodeCursorData = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export const decodeCursorData = <T>(cursor: string, shape: z.ZodType<T>): T => {
  try {
    const raw: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    return shape.parse(raw);
  } catch {
    throw invalidCursorError();
  }
};

export const encodeCursor = ({ createdAt, id }: CursorKey): string =>
  Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString(
    "base64url",
  );

const CursorShape = z.tuple([z.iso.datetime(), z.uuid()]);

export const decodeCursor = (cursor: string): CursorKey => {
  try {
    const raw: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    const [createdAt, id] = CursorShape.parse(raw);
    return { createdAt: new Date(createdAt), id };
  } catch {
    throw invalidCursorError();
  }
};

export const olderThanCursor = (cursor: string | undefined) => {
  if (!cursor) {
    return {};
  }
  const { createdAt, id } = decodeCursor(cursor);

  return {
    OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
  };
};

export const NEWEST_FIRST = [
  { createdAt: "desc" as const },
  { id: "desc" as const },
];

export const toPage = <T extends CursorKey>(
  rows: T[],
  limit: number,
  cursorOf: (row: T) => string,
): Page<T> => {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const last = data.at(-1);

  return {
    data,
    nextCursor: hasMore && last ? cursorOf(last) : null,
  };
};
