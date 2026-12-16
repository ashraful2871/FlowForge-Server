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
describe("list tasks", () => {
  // API দিয়ে task বানিয়ে, test-এর জন্য দরকারি field সরাসরি DB-তে বসায়
  const seedTasks = async (
    orgId: string,
    projectId: string,
    agent: Parameters<typeof createTask>[0],
    rows: {
      title?: string;
      status?: "TODO" | "IN_PROGRESS" | "DONE";
      dueDate?: string;
    }[],
  ) => {
    const created = [];
    for (const row of rows) {
      const task = await createTask(agent, orgId, projectId, {
        title: row.title ?? "Task",
        ...(row.dueDate ? { dueDate: row.dueDate } : {}),
      });
      if (row.status) {
        await prisma.task.update({
          where: { id: task.id },
          data: { status: row.status },
        });
      }
      created.push(task);
    }
    return created;
  };

  // res.body-র type any; unknown নিয়ে ভেতরে একবার cast করি
  const keysOf = (body: unknown): string[] =>
    (body as { data: { key: string }[] }).data.map((task) => task.key);

  it("lists newest first and pages with a cursor", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [{}, {}, {}, {}, {}]);

    const first = await owner.agent.get(`${base}?limit=2`);
    const second = await owner.agent.get(
      `${base}?limit=2&cursor=${first.body.nextCursor}`,
    );
    const third = await owner.agent.get(
      `${base}?limit=2&cursor=${second.body.nextCursor}`,
    );

    expect(keysOf(first.body)).toEqual(["WEB-5", "WEB-4"]);
    expect(keysOf(second.body)).toEqual(["WEB-3", "WEB-2"]);
    expect(keysOf(third.body)).toEqual(["WEB-1"]);
    expect(third.body.nextCursor).toBeNull();
  });

  it("sorts oldest first", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [{}, {}, {}]);

    const res = await owner.agent.get(`${base}?sort=oldest`);
    expect(keysOf(res.body)).toEqual(["WEB-1", "WEB-2", "WEB-3"]);
  });

  it("sorts by due date with undated tasks last, across pages", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [
      { dueDate: "2026-12-20" }, // WEB-1
      {}, // WEB-2
      { dueDate: "2026-12-10" }, // WEB-3
      { dueDate: "2026-12-20" }, // WEB-4
      {}, // WEB-5
    ]);

    const keys: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = cursor
        ? `${base}?sort=dueDate&limit=2&cursor=${cursor}`
        : `${base}?sort=dueDate&limit=2`;
      const res = await owner.agent.get(url);
      keys.push(...keysOf(res.body));
      cursor = res.body.nextCursor as string | null;
    } while (cursor);

    expect(keys).toEqual(["WEB-3", "WEB-1", "WEB-4", "WEB-2", "WEB-5"]);
  });

  it("filters by a list of statuses", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [
      { status: "TODO" },
      { status: "IN_PROGRESS" },
      { status: "DONE" },
    ]);

    const res = await owner.agent.get(`${base}?status=TODO,IN_PROGRESS`);
    expect(keysOf(res.body)).toEqual(["WEB-2", "WEB-1"]);
  });

  it("filters by assignee: me, none or a member", async () => {
    const { owner, org, projectId, base } = await setup();
    const member = await addMember(org.id, "MEMBER");
    await createTask(owner.agent, org.id, projectId, {
      assigneeId: owner.user.id,
    });
    await createTask(owner.agent, org.id, projectId, {
      assigneeId: member.user.id,
    });
    await createTask(owner.agent, org.id, projectId);

    const mine = await owner.agent.get(`${base}?assignee=me`);
    const nobody = await owner.agent.get(`${base}?assignee=none`);
    const theirs = await owner.agent.get(`${base}?assignee=${member.user.id}`);

    expect(keysOf(mine.body)).toEqual(["WEB-1"]);
    expect(keysOf(nobody.body)).toEqual(["WEB-3"]);
    expect(keysOf(theirs.body)).toEqual(["WEB-2"]);
  });

  it("filters by due date (inclusive) and searches titles", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [
      { title: "Fix login bug", dueDate: "2026-12-10" },
      { title: "Write docs", dueDate: "2026-12-11" },
      { title: "Login page copy" },
    ]);

    const due = await owner.agent.get(`${base}?dueBy=2026-12-10`);
    const search = await owner.agent.get(`${base}?q=LOGIN`);

    expect(keysOf(due.body)).toEqual(["WEB-1"]);
    expect(keysOf(search.body)).toEqual(["WEB-3", "WEB-1"]);
  });

  it("only lists tasks of the project in the URL", async () => {
    const { owner, org, projectId, base } = await setup();
    const other = await createProject(owner.agent, org.id);
    await createTask(owner.agent, org.id, projectId);
    await createTask(owner.agent, org.id, other.id);

    const res = await owner.agent.get(base);
    expect(keysOf(res.body)).toEqual(["WEB-1"]);
  });

  it("returns 422 for an unknown status", async () => {
    const { owner, base } = await setup();
    const res = await owner.agent.get(`${base}?status=TODO,FINISHED`);

    expect(res.status).toBe(422);
  });

  it("returns 400 INVALID_CURSOR for a cursor from another sort", async () => {
    const { owner, org, projectId, base } = await setup();
    await seedTasks(org.id, projectId, owner.agent, [{}, {}, {}]);

    const first = await owner.agent.get(`${base}?limit=1`);
    const res = await owner.agent.get(
      `${base}?sort=oldest&limit=1&cursor=${first.body.nextCursor}`,
    );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_CURSOR");
  });
});
