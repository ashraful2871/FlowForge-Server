import z from "zod";
import { paginationQuery } from "../../lib/pagination";

export const CreateTaskBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10000).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  assigneeId: z.uuid().optional(),
  dueDate: z.iso.date().optional(),
});

export type CreateTaskInput = z.infer<typeof CreateTaskBody>;

const TASK_STATUS = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;
const TASK_PRIORITY = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const TASK_SORTS = ["newest", "oldest", "dueDate"] as const;
export type TaskSort = (typeof TASK_SORTS)[number];

const commaList = <T extends readonly [string, ...string[]]>(value: T) =>
  z
    .string()
    .transform((raw) =>
      raw
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(value)).min(1));

export const ListTaskQuery = paginationQuery.extend({
  status: commaList(TASK_STATUS).optional(),
  priority: commaList(TASK_PRIORITY).optional(),
  assignee: z.union([z.literal("me"), z.literal("none"), z.uuid()]).optional(),
  dueBy: z.iso.date().optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(TASK_SORTS).default("newest"),
});

export type ListTaskInput = z.infer<typeof ListTaskQuery>;
