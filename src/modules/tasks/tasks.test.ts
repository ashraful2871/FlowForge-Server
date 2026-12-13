import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../../../tests/helpers/db";
import {
  addMember,
  createOrg,
  createProject,
  createTask,
  signUp,
} from "../../../tests/helpers/seed";
import { prisma } from "../../lib/db";

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const setup = async () => {
  const owner = await signUp("Owner");
  const org = await createOrg(owner.agent);
  const created = await owner.agent
    .post(`/api/v1/orgs/${org.id}/projects`)
    .send({ name: "Website", key: "WEB" });
  const projectId = created.body.id as string;
  return {
    owner,
    org,
    projectId,
    base: `/api/v1/orgs/${org.id}/projects/${projectId}/tasks`,
  };
};

describe("create tasks", () => {
  it("MEMBER creates a task numbered WEB-1 with sensible defaults", async () => {
    const { org, base } = await setup();
    const member = await addMember(org.id, "MEMBER");

    const res = await member.agent.post(base).send({ title: "Fix header" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      key: "WEB-1",
      number: 1,
      status: "TODO",
      priority: "MEDIUM",
      reporterId: member.user.id,
      assigneeId: null,
      dueDate: null,
      version: 1,
    });
  });

  it("numbers tasks per project", async () => {
    const { owner, org, projectId } = await setup();
    const other = await createProject(owner.agent, org.id);

    const a = await createTask(owner.agent, org.id, projectId);
    const b = await createTask(owner.agent, org.id, projectId);
    const c = await createTask(owner.agent, org.id, other.id);

    expect([a.number, b.number, c.number]).toEqual([1, 2, 1]);
    expect(b.key).toBe("WEB-2");
  });

  it("gives every task a unique number even when created at once", async () => {
    const { owner, org, projectId } = await setup();

    const tasks = await Promise.all(
      Array.from({ length: 10 }, () =>
        createTask(owner.agent, org.id, projectId),
      ),
    );

    const numbers = tasks.map((t) => t.number).sort((x, y) => x - y);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("VIEWER cannot create a task", async () => {
    const { org, base } = await setup();
    const viewer = await addMember(org.id, "VIEWER");

    const res = await viewer.agent.post(base).send({ title: "Nope" });
    expect(res.status).toBe(403);
  });

  it("returns 409 PROJECT_ARCHIVED for an archived project", async () => {
    const { owner, org, projectId, base } = await setup();
    await owner.agent.post(
      `/api/v1/orgs/${org.id}/projects/${projectId}/archive`,
    );

    const res = await owner.agent.post(base).send({ title: "Late task" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_ARCHIVED");
  });

  it("assigns an active member", async () => {
    const { owner, org, base } = await setup();
    const member = await addMember(org.id, "MEMBER");

    const res = await owner.agent
      .post(base)
      .send({ title: "Write copy", assigneeId: member.user.id });
    expect(res.status).toBe(201);
    expect(res.body.assigneeId).toBe(member.user.id);
  });

  it("rejects an assignee from outside the organization", async () => {
    const { owner, base } = await setup();
    const stranger = await signUp("Stranger");

    const res = await owner.agent
      .post(base)
      .send({ title: "Write copy", assigneeId: stranger.user.id });
    expect(res.status).toBe(422);
    expect(res.body.error.fields.assigneeId).toBeDefined();
    expect(await prisma.task.count()).toBe(0);
  });

  it("keeps the due date as a plain date", async () => {
    const { owner, base } = await setup();

    const res = await owner.agent
      .post(base)
      .send({ title: "Launch", dueDate: "2026-12-20" });
    expect(res.status).toBe(201);
    expect(res.body.dueDate).toBe("2026-12-20");
  });

  it("returns 422 for an impossible due date", async () => {
    const { owner, base } = await setup();

    const res = await owner.agent
      .post(base)
      .send({ title: "Launch", dueDate: "2026-13-01" });
    expect(res.status).toBe(422);
  });
});

describe("read a task", () => {
  it("VIEWER can read a task", async () => {
    const { owner, org, projectId, base } = await setup();
    const task = await createTask(owner.agent, org.id, projectId);
    const viewer = await addMember(org.id, "VIEWER");

    const res = await viewer.agent.get(`${base}/${task.id}`);
    expect(res.status).toBe(200);
    expect(res.body.key).toBe("WEB-1");
  });

  it("returns 404 when the task belongs to another project", async () => {
    const { owner, org, projectId } = await setup();
    const task = await createTask(owner.agent, org.id, projectId);
    const other = await createProject(owner.agent, org.id);

    const res = await owner.agent.get(
      `/api/v1/orgs/${org.id}/projects/${other.id}/tasks/${task.id}`,
    );
    expect(res.status).toBe(404);
  });
});
