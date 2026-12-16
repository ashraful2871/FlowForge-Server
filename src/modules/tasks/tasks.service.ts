import z from "zod";
import type { Membership, Prisma, Task } from "../../generated/prisma/client";
import type { TaskPriority, TaskStatus } from "../../generated/prisma/enums";
import { prisma } from "../../lib/db";
import { AppError, conflictError, notFoundError } from "../../lib/errors";
import { assertCan } from "../../lib/policy";
import { parseIdParam } from "../../lib/validation";
import { findProject } from "../projects/projects.service";
import {
  TASK_SORTS,
  type CreateTaskInput,
  type ListTaskInput,
  type TaskSort,
} from "./tasks.schema";
import {
  decodeCursorData,
  encodeCursorData,
  invalidCursorError,
  toPage,
  type Page,
} from "../../lib/pagination";

export type TaskSummary = {
  id: string;
  key: string;
  number: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  reporterId: string | null;
  dueDate: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

const toDateOnly = (value: string): Date => new Date(`${value}T00:00:00.000Z`);

const fromDateOnly = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

const toTaskSummary = (task: Task, projectKey: string): TaskSummary => ({
  id: task.id,
  key: `${projectKey}-${task.number}`,
  number: task.number,
  title: task.title,
  description: task.description,
  status: task.status,
  priority: task.priority,
  assigneeId: task.assigneeId,
  reporterId: task.reporterId,
  dueDate: fromDateOnly(task.dueDate),
  version: task.version,
  createdAt: task.createdAt,
  updatedAt: task.updatedAt,
});

const assertAssignable = async (
  organizationId: string,
  userId: string,
): Promise<void> => {
  const membership = await prisma.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
  });

  if (!membership || membership.status !== "ACTIVE") {
    throw new AppError(422, "VALIDATION_ERROR", "Invalid assignee", {
      assigneeId: "Must be an active member of this organization",
    });
  }
};

const createTask = async (
  actor: Membership,
  rawProjectId: unknown,
  input: CreateTaskInput,
): Promise<TaskSummary> => {
  assertCan(actor.role, "task:write");
  const project = await findProject(actor.organizationId, rawProjectId);

  if (project.status === "ARCHIVED") {
    throw conflictError(
      "PROJECT_ARCHIVED",
      "Unarchive the project to add tasks",
    );
  }
  if (input.assigneeId) {
    await assertAssignable(actor.organizationId, input.assigneeId);
  }

  const task = await prisma.$transaction(async (tx) => {
    const { taskCounter } = await tx.project.update({
      where: {
        id: project.id,
      },
      data: {
        taskCounter: { increment: 1 },
      },
      select: { taskCounter: true },
    });
    return tx.task.create({
      data: {
        organizationId: actor.organizationId,
        projectId: project.id,
        number: taskCounter,
        title: input.title,
        description: input.description,
        priority: input.priority,
        assigneeId: input.assigneeId,
        reporterId: actor.userId,
        dueDate: input.dueDate ? toDateOnly(input.dueDate) : undefined,
      },
    });
  });

  return toTaskSummary(task, project.key);
};

const getTask = async (
  actor: Membership,
  rawProjectId: unknown,
  rawTaskId: unknown,
): Promise<TaskSummary> => {
  assertCan(actor.role, "project:read");

  const project = await findProject(actor.organizationId, rawProjectId);
  const id = parseIdParam(rawTaskId);

  const task = await prisma.task.findFirst({
    where: {
      id,
      organizationId: actor.organizationId,
      projectId: project.id,
    },
  });

  if (!task) {
    throw notFoundError("Task not found");
  }

  return toTaskSummary(task, project.key);
};

const ORDER_BY: Record<TaskSort, Prisma.TaskOrderByWithRelationInput[]> = {
  newest: [{ number: "desc" }],
  oldest: [{ number: "asc" }],
  dueDate: [{ dueDate: { sort: "asc", nulls: "last" } }, { number: "asc" }],
};

const TaskCursorShape = z.object({
  s: z.enum(TASK_SORTS),
  n: z.number().int().positive(),
  d: z.iso.date().nullable(),
});

type TaskCursor = z.infer<typeof TaskCursorShape>;

const taskCursorOf = (sort: TaskSort) => (task: Task) =>
  encodeCursorData({
    s: sort,
    n: task.number,
    d: fromDateOnly(task.dueDate),
  } satisfies TaskCursor);

const afterCursor = (cursor: TaskCursor): Prisma.TaskWhereInput => {
  if (cursor.s === "newest") {
    return { number: { lt: cursor.n } };
  }
  if (cursor.s === "oldest") {
    return { number: { gt: cursor.n } };
  }

  if (cursor.d === null) {
    return { dueDate: null, number: { gt: cursor.n } };
  }

  const due = toDateOnly(cursor.d);

  return {
    OR: [
      { dueDate: { gt: due } },
      { dueDate: due, number: { gt: cursor.n } },
      { dueDate: null },
    ],
  };
};

const listTask = async (
  actor: Membership,
  rawProjectId: unknown,
  query: ListTaskInput,
): Promise<Page<TaskSummary>> => {
  assertCan(actor.role, "project:read");

  const project = await findProject(actor.organizationId, rawProjectId);
  const filters: Prisma.TaskWhereInput[] = [];
  if (query.status) {
    filters.push({ status: { in: query.status } });
  }

  if (query.priority) {
    filters.push({ priority: { in: query.priority } });
  }
  if (query.assignee === "me") {
    filters.push({ assigneeId: actor.userId });
  } else if (query.assignee === "none") {
    filters.push({ assigneeId: null });
  } else if (query.assignee) {
    filters.push({ assigneeId: query.assignee });
  }
  if (query.dueBy) {
    filters.push({ dueDate: { lte: toDateOnly(query.dueBy) } });
  }
  if (query.q) {
    filters.push({ title: { contains: query.q, mode: "insensitive" } });
  }
  if (query.cursor) {
    const cursor = decodeCursorData(query.cursor, TaskCursorShape);
    if (cursor.s !== query.sort) {
      throw invalidCursorError();
    }

    filters.push(afterCursor(cursor));
  }

  const rows = await prisma.task.findMany({
    where: {
      organizationId: actor.organizationId,
      projectId: project.id,
      AND: filters,
    },

    orderBy: ORDER_BY[query.sort],
    take: query.limit + 1,
  });

  const page = toPage(rows, query.limit, taskCursorOf(query.sort));
  return {
    ...page,
    data: page.data.map((task) => toTaskSummary(task, project.key)),
  };
};

export const TaskServices = { createTask, getTask, listTask };
