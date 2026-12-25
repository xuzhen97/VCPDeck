import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module.js";
import { ProjectForgeModule } from "../projectforge/projectforge.module.js";
import { StudioConfigController } from "./studio-config.controller.js";
import { StudioConfigService } from "./studio-config.service.js";

/** 跨宿主 Agent Studio 插件统一配置中心模块（ADR-0087）。 */
@Module({
	imports: [PrismaModule, ProjectForgeModule],
	controllers: [StudioConfigController],
	providers: [StudioConfigService],
	exports: [StudioConfigService],
})
export class StudioConfigModule {}
