import type { FastifyInstance } from "fastify";
import type { ApiContext } from "./context.js";
import { registerEditSessionRoutes } from "./routes/editSessions.js";
import { registerFileRoutes } from "./routes/files.js";
import { registerGalleryRoutes } from "./routes/gallery.js";
import { registerJobRoutes } from "./routes/jobs.js";
import { registerMetaRoutes } from "./routes/meta.js";
import { registerModelRoutes } from "./routes/models.js";
import { registerOutputRoutes } from "./routes/outputs.js";
import { registerPatternDraftRoutes } from "./routes/patternDrafts.js";
import { registerPatternPipelineRoutes } from "./routes/patternPipelines.js";
import { registerPatternRoutes } from "./routes/patterns.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerProviderRoutes } from "./routes/providers.js";
import { registerSearchSourceRoutes } from "./routes/searchSources.js";
import { registerSuiteForgeRoutes } from "./routes/suiteForge.js";
import { registerSuiteRoutes } from "./routes/suites.js";
import { registerStoryboardRoutes } from "./routes/storyboard.js";
import { registerUserTemplateRoutes } from "./routes/userTemplates.js";

export function registerApiRoutes(app: FastifyInstance, ctx: ApiContext): void {
  registerMetaRoutes(app, ctx);
  registerUserTemplateRoutes(app, ctx);
  registerSuiteRoutes(app, ctx);
  registerSuiteForgeRoutes(app, ctx);
  registerModelRoutes(app, ctx);
  registerGalleryRoutes(app, ctx);
  registerPatternRoutes(app, ctx);
  registerPatternDraftRoutes(app, ctx);
  registerPatternPipelineRoutes(app, ctx);
  registerProviderRoutes(app, ctx);
  registerSearchSourceRoutes(app, ctx);
  registerProjectRoutes(app, ctx);
  registerStoryboardRoutes(app, ctx);
  registerEditSessionRoutes(app, ctx);
  registerJobRoutes(app, ctx);
  registerOutputRoutes(app, ctx);
  registerFileRoutes(app, ctx);
}
