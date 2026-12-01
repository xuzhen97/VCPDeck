import { Module } from "@nestjs/common";
import { ClientModule } from "../client/client.module.js";
import { EventsModule } from "../events/events.module.js";
import { FeatureModule } from "../feature/feature.module.js";
import { FrpModule } from "../frp/frp.module.js";
import { JobModule } from "../job/job.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { TaskModule } from "../task/task.module.js";
import { McpAdminController } from "./mcp-admin.controller.js";
import { McpAdminService } from "./mcp-admin.service.js";
import { McpBuiltinProvider } from "./mcp-builtin-provider.js";
import { McpCatalogService } from "./mcp-catalog.service.js";
import { McpGatewayService } from "./mcp-gateway.service.js";
import { McpProtocolController } from "./mcp-protocol.controller.js";

/** MCP Server 与懒加载 MCP Gateway 模块（ADR-0068）。 */
@Module({
	imports: [
		PrismaModule,
		ClientModule,
		FeatureModule,
		JobModule,
		EventsModule,
		FrpModule,
		TaskModule,
	],
	controllers: [McpProtocolController, McpAdminController],
	providers: [
		McpBuiltinProvider,
		McpCatalogService,
		McpGatewayService,
		McpAdminService,
	],
	exports: [McpAdminService, McpGatewayService, McpCatalogService],
})
export class McpModule {}
