import type {
  Membership,
  Project,
  ProjectStatus,
} from "../../generated/prisma/client";
import { writeAudit } from "../../lib/audit";
import { prisma } from "../../lib/db";
import { conflictError, notFoundError } from "../../lib/errors";
import {
  encodeCursor,
  NEWEST_FIRST,
  olderThanCursor,
  toPage,
  type Page,
} from "../../lib/pagination";
import { assertCan } from "../../lib/policy";
import { isUniqueViolation } from "../../lib/prismaErrors";
import { parseIdParam } from "../../lib/validation";
import type {
  CreateProjectInput,
  ListProjectInput,
  UpdateProjectInput,
} from "./projects.schema";

export type ProjectSummary = {
  id: string;
  name: string;
  key: string;
  description: string | null;
  status: ProjectStatus;
  createdAt: Date;
  updatedAt: Date;
};

const toProjectSummary = (project: Project): ProjectSummary => ({
  id: project.id,
  name: project.name,
  key: project.key,
  description: project.description,
  status: project.status,
  createdAt: project.createdAt,
  updatedAt: project.updatedAt,
});

export const findProject = async (
  organizationId: string,
  rawId: unknown,
): Promise<Project> => {
  const id = parseIdParam(rawId);
  const project = await prisma.project.findUnique({
    where: {
      id_organizationId: { id, organizationId },
    },
  });
  if (!project) {
    throw notFoundError("Project not found");
  }
  return project;
};

const CreateProject = async (
  actor: Membership,
  input: CreateProjectInput,
): Promise<ProjectSummary> => {
  assertCan(actor.role, "project:manage");
  try {
    const project = await prisma.project.create({
      data: {
        organizationId: actor.organizationId,
        name: input.name,
        key: input.key,
        description: input.description,
        createdById: actor.userId,
      },
    });
    return toProjectSummary(project);
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw conflictError(
        "PROJECT_KEY_TAKEN",
        "Another project in this organization uses this key",
      );
    }
    throw err;
  }
};

const listProjects = async (
  actor: Membership,
  query: ListProjectInput,
): Promise<Page<ProjectSummary>> => {
  assertCan(actor.role, "project:read");
  const rows = await prisma.project.findMany({
    where: {
      organizationId: actor.organizationId,
      status: query.status,
      ...olderThanCursor(query.cursor),
    },
    orderBy: NEWEST_FIRST,
    take: query.limit + 1,
  });

  const page = toPage(rows, query.limit, encodeCursor);

  return { ...page, data: page.data.map(toProjectSummary) };
};

const getProject = async (
  actor: Membership,
  rawId: unknown,
): Promise<ProjectSummary> => {
  assertCan(actor.role, "project:read");
  return toProjectSummary(await findProject(actor.organizationId, rawId));
};

const projectArchivedError = () =>
  conflictError("PROJECT_ARCHIVED", "Unarchive the project to change it");

const updateProject = async (
  actor: Membership,
  rawId: unknown,
  input: UpdateProjectInput,
): Promise<ProjectSummary> => {
  assertCan(actor.role, "project:manage");
  const project = await findProject(actor.organizationId, rawId);

  if (project.status === "ARCHIVED") {
    throw projectArchivedError();
  }

  const updated = await prisma.project.update({
    where: { id: project.id },
    data: {
      name: input.name,
      description: input.description,
    },
  });
  return toProjectSummary(updated);
};

const setArchived = async (
  actor: Membership,
  rawId: unknown,
  archived: boolean,
): Promise<ProjectSummary> => {
  assertCan(actor.role, "project:manage");

  const project = await findProject(actor.organizationId, rawId);
  const target: ProjectStatus = archived ? "ARCHIVED" : "ACTIVE";

  if (project.status === target) {
    return toProjectSummary(project);
  }

  return prisma.$transaction(async (tx) => {
    const update = await prisma.project.update({
      where: {
        id: project.id,
      },
      data: {
        status: target,
      },
    });
    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.userId,
      action: "PROJECT_ARCHIVE",
      targetedType: "Project",
      targetedId: project.id,
      metaData: { archived },
    });
    return toProjectSummary(update);
  });
};

const deleteProject = async (
  actor: Membership,
  rawId: unknown,
): Promise<void> => {
  assertCan(actor.role, "project:manage");

  const project = await findProject(actor.organizationId, rawId);

  if (project.status !== "ARCHIVED") {
    throw conflictError(
      "PROJECT_NOT_ARCHIVED",
      "Archived the project before delete it",
    );
  }
  await prisma.project.delete({
    where: {
      id: project.id,
    },
  });
};

export const ProjectServices = {
  CreateProject,
  listProjects,
  getProject,
  updateProject,
  setArchived,
  deleteProject,
};
