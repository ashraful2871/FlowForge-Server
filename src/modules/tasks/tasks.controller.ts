import type { Request, Response } from "express";
import { CreateTaskBody } from "./tasks.schema";

const createTaskHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const input = CreateTaskBody.parse(req.body);
};
