import { Router } from "express";
import { ProjectController } from "./projects.controller";
import { createTaskRoute } from "../tasks/tasks.routes";

export const createProjectRouter = (): Router => {
  const router = Router();

  router.post("/", ProjectController.createProjectHandler);
  router.get("/", ProjectController.listProjectHandler);
  router.get("/:projectId", ProjectController.getProjectHandler);
  router.patch("/:projectId", ProjectController.updateProjectHandler);
  router.post("/:projectId/archive", ProjectController.archivedProjectHandler);
  router.post(
    "/:projectId/unarchive",
    ProjectController.unArchivedProjectHandler,
  );

  router.delete("/:projectId", ProjectController.deleteProjectHandler);
  router.use("/:projectId/tasks", createTaskRoute());

  return router;
};
