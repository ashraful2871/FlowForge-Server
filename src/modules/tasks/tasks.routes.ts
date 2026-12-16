import { Router } from "express";
import { TaskController } from "./tasks.controller";

export const createTaskRoute = (): Router => {
  const router = Router({ mergeParams: true });

  router.post("/", TaskController.createTaskHandler);
  router.get("/", TaskController.listTaskHandler);
  router.get("/:taskId", TaskController.getTaskHandler);

  return router;
};
