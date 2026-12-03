import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { resetDb } from "../../../tests/helpers/db";
import {
  addMember,
  createOrg,
  createProject,
  signUp,
} from "../../../tests/helpers/seed";
import { prisma } from "../../lib/db";

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const ownerWithOrg = async () => {
  const owner = await signUp("Owner");
  const org = await createOrg(owner.agent);
  return { owner, org, base: `/api/v1/orgs/${org.id}/projects` };
};

describe("create and read projects", () => {
  it("ADMIN creates a project with an uppercase key", async () => {
    const { org, base } = await ownerWithOrg();
    const admin = await addMember(org.id, "ADMIN");

    const res = await admin.agent
      .post(base)
      .send({ name: "Website", key: "web" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ key: "WEB", status: "ACTIVE" });
    expect(res.body.taskCounter).toBeUndefined();

    const row = await prisma.project.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.createdById).toBe(admin.user.id);
  });

  it("MEMBER cannot create a project", async () => {
    const { org, base } = await ownerWithOrg();
    const member = await addMember(org.id, "MEMBER");

    const res = await member.agent
      .post(base)
      .send({ name: "Website", key: "WEB" });
    expect(res.status).toBe(403);
  });

  it("returns 409 PROJECT_KEY_TAKEN for a key used in the same org", async () => {
    const { owner, base } = await ownerWithOrg();
    await owner.agent.post(base).send({ name: "One", key: "WEB" });

    const res = await owner.agent.post(base).send({ name: "Two", key: "web" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_KEY_TAKEN");
  });

  it.each(["1WEB", "W", "WEB-APP", "TOOLONGKEY1"])(
    "returns 422 for key %j",
    async (key) => {
      const { owner, base } = await ownerWithOrg();
      const res = await owner.agent.post(base).send({ name: "P", key });

      expect(res.status).toBe(422);
    },
  );

  it("VIEWER can list and read projects", async () => {
    const { owner, org, base } = await ownerWithOrg();
    const project = await createProject(owner.agent, org.id);
    const viewer = await addMember(org.id, "VIEWER");

    const list = await viewer.agent.get(base);
    const one = await viewer.agent.get(`${base}/${project.id}`);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(one.status).toBe(200);
    expect(one.body.id).toBe(project.id);
  });

  it("returns 404 for a project id that does not exist", async () => {
    const { owner, base } = await ownerWithOrg();
    const res = await owner.agent.get(
      `${base}/00000000-0000-4000-8000-000000000000`,
    );

    expect(res.status).toBe(404);
  });
});

describe("update, archive and delete projects", () => {
  it("clears the description with null", async () => {
    const { owner, base } = await ownerWithOrg();
    const created = await owner.agent
      .post(base)
      .send({ name: "Website", key: "WEB", description: "Old text" });

    const res = await owner.agent
      .patch(`${base}/${created.body.id}`)
      .send({ description: null });
    expect(res.status).toBe(200);
    expect(res.body.description).toBeNull();
    expect(res.body.name).toBe("Website");
  });

  it("archives, hides from the default list and writes an audit row", async () => {
    const { owner, org, base } = await ownerWithOrg();
    const project = await createProject(owner.agent, org.id);

    const res = await owner.agent.post(`${base}/${project.id}/archive`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ARCHIVED");

    const active = await owner.agent.get(base);
    const archived = await owner.agent.get(`${base}?status=ARCHIVED`);
    expect(active.body.data).toHaveLength(0);
    expect(archived.body.data).toHaveLength(1);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "PROJECT_ARCHIVE" },
    });
    expect(audit.metaData).toEqual({ archived: true });
  });

  it("returns 409 PROJECT_ARCHIVED when editing an archived project", async () => {
    const { owner, org, base } = await ownerWithOrg();
    const project = await createProject(owner.agent, org.id);
    await owner.agent.post(`${base}/${project.id}/archive`);

    const res = await owner.agent
      .patch(`${base}/${project.id}`)
      .send({ name: "New name" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PROJECT_ARCHIVED");
  });

  it("deletes only after archiving", async () => {
    const { owner, org, base } = await ownerWithOrg();
    const project = await createProject(owner.agent, org.id);

    const early = await owner.agent.delete(`${base}/${project.id}`);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("PROJECT_NOT_ARCHIVED");

    await owner.agent.post(`${base}/${project.id}/archive`);
    const res = await owner.agent.delete(`${base}/${project.id}`);
    expect(res.status).toBe(204);
    expect(await prisma.project.count()).toBe(0);
  });
});

describe("project list pagination", () => {
  // createdAt হাতে বসানো: কোনটা নতুন সেটা নিশ্চিত জানা থাকে
  const seedProjects = async (orgId: string, count: number) => {
    const base = Date.parse("2026-01-01T00:00:00Z");
    await prisma.project.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        organizationId: orgId,
        name: `Project ${i + 1}`,
        key: `P${i + 1}`,
        createdAt: new Date(base + i * 60_000),
      })),
    });
  };

  it("walks every page newest first with no duplicates", async () => {
    const { owner, org, base } = await ownerWithOrg();
    await seedProjects(org.id, 5);

    const names: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = cursor
        ? `${base}?limit=2&cursor=${cursor}`
        : `${base}?limit=2`;
      const res = await owner.agent.get(url);
      expect(res.status).toBe(200);
      names.push(...(res.body.data as { name: string }[]).map((p) => p.name));
      cursor = res.body.nextCursor as string | null;
      pages += 1;
    } while (cursor);

    expect(pages).toBe(3);
    expect(names).toEqual([
      "Project 5",
      "Project 4",
      "Project 3",
      "Project 2",
      "Project 1",
    ]);
  });

  it("breaks ties on createdAt by id", async () => {
    const { owner, org, base } = await ownerWithOrg();
    const sameTime = new Date("2026-01-01T00:00:00Z");
    await prisma.project.createMany({
      data: ["A", "B", "C", "D"].map((key) => ({
        organizationId: org.id,
        name: key,
        key: `T${key}`,
        createdAt: sameTime,
      })),
    });

    const first = await owner.agent.get(`${base}?limit=2`);
    const second = await owner.agent.get(
      `${base}?limit=2&cursor=${first.body.nextCursor}`,
    );

    const ids = [...first.body.data, ...second.body.data].map(
      (p: { id: string }) => p.id,
    );
    expect(new Set(ids).size).toBe(4);
    expect(second.body.nextCursor).toBeNull();
  });

  it("does not repeat a project when a new one is added between pages", async () => {
    const { owner, org, base } = await ownerWithOrg();
    await seedProjects(org.id, 4);

    const first = await owner.agent.get(`${base}?limit=2`);
    await owner.agent.post(base).send({ name: "Brand new", key: "NEW" });
    const second = await owner.agent.get(
      `${base}?limit=2&cursor=${first.body.nextCursor}`,
    );

    expect((second.body.data as { name: string }[]).map((p) => p.name)).toEqual(
      ["Project 2", "Project 1"],
    );
  });

  it.each(["0", "101", "abc"])("returns 422 for limit=%s", async (limit) => {
    const { owner, base } = await ownerWithOrg();
    const res = await owner.agent.get(`${base}?limit=${limit}`);

    expect(res.status).toBe(422);
  });

  it("returns 400 INVALID_CURSOR for a tampered cursor", async () => {
    const { owner, base } = await ownerWithOrg();
    const res = await owner.agent.get(`${base}?cursor=not-a-real-cursor`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_CURSOR");
  });
});
