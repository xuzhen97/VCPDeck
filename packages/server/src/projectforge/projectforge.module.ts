import { Module } from "@nestjs/common";
import { ClientModule } from "../client/client.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { VcpBridgeModule } from "../vcp-bridge/vcp-bridge.module.js";
import { ProjectForgeBroker } from "./projectforge-broker.js";
import { ProjectForgeLocalAuthService } from "./projectforge-local-auth.service.js";
import { ProjectForgeController } from "./projectforge.controller.js";
import { ProjectForgeService } from "./projectforge.service.js";

@Module({
	imports: [PrismaModule, ClientModule, VcpBridgeModule],
	controllers: [ProjectForgeController],
	providers: [
		ProjectForgeBroker,
		ProjectForgeService,
		ProjectForgeLocalAuthService,
	],
	exports: [
		ProjectForgeBroker,
		ProjectForgeService,
		ProjectForgeLocalAuthService,
	],
})
export class ProjectForgeModule {}
