import { randomUUID } from "node:crypto";
import { newAgent } from "./agent";
import { prisma } from "../../src/lib/db";
import type { OrgRole } from "../../src/generated/prisma/enums";
import { generateToken, hashToken } from "../../src/lib/token";

export const TEST_PASSWORD = "correct-horse-battery";
export type TestOrg = { id: string; name: string; slug: string };

type Agent = ReturnType<typeof newAgent>;
export type TestUser = { id: string; name: string; email: string };

export function uniqueEmail(): string {
  return `user-${randomUUID().slice(0, 8)}@test.dev`;
}

// API দিয়ে register করে; ফেরত agent-এ আসল session cookie থাকে
export async function signUp(
  name = "Test User",
): Promise<{ agent: Agent; user: TestUser }> {
  const agent = newAgent();
  const res = await agent
    .post("/api/v1/auth/register")
    .send({ name, email: uniqueEmail(), password: TEST_PASSWORD });

  if (res.status !== 201) {
    throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { agent, user: res.body.user as TestUser };
}

// API দিয়ে org বানায়; slug প্রতিবার আলাদা, তাই test-গুলো একে অন্যের সাথে ধাক্কা খায় না
export const createOrg = async (agent: Agent): Promise<TestOrg> => {
  const slug = `org-${randomUUID().slice(0, 8)}`;
  const res = await agent.post("/api/v1/orgs").send({ name: "Test Org", slug });

  if (res.status !== 201) {
    throw new Error(
      `createOrg failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return res.body as TestOrg;
};

export const addMember = async (
  orgId: string,
  role: OrgRole,
): Promise<{ agent: Agent; user: TestUser }> => {
  const member = await signUp("Member");
  await prisma.membership.create({
    data: { organizationId: orgId, userId: member.user.id, role },
  });
  return member;
};
// API token ফেরত দেয় না, তাই test নিজে token বানিয়ে hash-টা DB-তে রাখে
export const createInvite = async (input: {
  orgId: string;
  email: string;
  role: OrgRole;
  invitedById: string;
  expiresAt?: Date;
}): Promise<{ id: string; token: string }> => {
  const token = generateToken();
  const invitation = await prisma.invitation.create({
    data: {
      organizationId: input.orgId,
      email: input.email,
      role: input.role,
      invitedById: input.invitedById,
      tokenHash: hashToken(token),
      expiresAt: input.expiresAt ?? new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return { id: invitation.id, token };
};

export const createResetToken = async (
  userId: string,
  expiresAt = new Date(Date.now() + 30 * 60 * 1000),
): Promise<string> => {
  const token = generateToken();
  await prisma.passwordResetToken.create({
    data: { userId, tokenHash: hashToken(token), expiresAt },
  });
  return token;
};

// দুটো আলাদা org: A-র মালিক দিয়ে B-র সব জিনিসে হাত দেওয়ার চেষ্টা হবে
export const seedTwoOrgs = async () => {
  const a = await signUp("Owner A");
  const b = await signUp("Owner B");
  const orgA = await createOrg(a.agent);
  const orgB = await createOrg(b.agent);
  const bMember = await addMember(orgB.id, "MEMBER");
  const bInvite = await createInvite({
    orgId: orgB.id,
    email: uniqueEmail(),
    role: "MEMBER",
    invitedById: b.user.id,
  });
  const bProject = await createProject(b.agent, orgB.id);
  const bTask = await createTask(b.agent, orgB.id, bProject.id);

  return {
    agentA: a.agent,
    orgA,
    orgB,
    ownerBId: b.user.id,
    bMemberId: bMember.user.id,
    bInviteId: bInvite.id,
    bProjectId: bProject.id,
    bTaskId: bTask.id,
  };
};

export type TestProject = { id: string; name: string; key: string };

// API দিয়ে project বানায়; key প্রতিবার আলাদা, তাই একই org-এ একাধিক বানানো যায়
export const createProject = async (
  agent: Agent,
  orgId: string,
): Promise<TestProject> => {
  const key = `P${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  const res = await agent
    .post(`/api/v1/orgs/${orgId}/projects`)
    .send({ name: "Test Project", key });

  if (res.status !== 201) {
    throw new Error(
      `createProject failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return res.body as TestProject;
};

export type TestTask = { id: string; key: string; number: number };

// API দিয়ে task বানায়
export const createTask = async (
  agent: Agent,
  orgId: string,
  projectId: string,
  body: Record<string, unknown> = {},
): Promise<TestTask> => {
  const res = await agent
    .post(`/api/v1/orgs/${orgId}/projects/${projectId}/tasks`)
    .send({ title: "Test task", ...body });

  if (res.status !== 201) {
    throw new Error(
      `createTask failed: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return res.body as TestTask;
};
