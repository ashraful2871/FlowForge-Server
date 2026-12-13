import z from "zod";

export const CreateTaskBody = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(10000).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  assigneeId: z.uuid().optional(),
  dueDate: z.iso.date().optional(),
});

export type CreateTaskInput = z.infer<typeof CreateTaskBody>;
