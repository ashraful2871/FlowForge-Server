import type { Request, Response } from "express";
import { CreateTaskBody, ListTaskQuery } from "./tasks.schema";
import { TaskServices } from "./tasks.service";
import { getMembership } from "../../middleware/requireMembership";

const createTaskHandler = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const input = CreateTaskBody.parse(req.body);
  const task = await TaskServices.createTask(
    getMembership(req),
    req.params.projectId,
    input,
  );

  res.status(201).json(task);
};

const getTaskHandler = async (req: Request, res: Response): Promise<void> => {
  const task = await TaskServices.getTask(
    getMembership(req),
    req.params.projectId,
    req.params.taskId,
  );
  res.json(task);
};

const listTaskHandler = async (req: Request, res: Response): Promise<void> => {
  const query = ListTaskQuery.parse(req.query);
  const page = await TaskServices.listTask(
    getMembership(req),
    req.params.projectId,
    query,
  );

  res.json(page);
};

export const TaskController = {
  createTaskHandler,
  getTaskHandler,
  listTaskHandler,
};
