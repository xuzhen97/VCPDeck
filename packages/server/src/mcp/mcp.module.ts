import { Inject, Module, type OnModuleInit } from "@nestjs/common";
import { A2aModule } from "../a2a/a2a.module.js";
import { AgentRegistryModule } from "../agent-registry/agent-registry.module.js";
import { ClientInstallerModule } from "../client-installer/client-installer.module.js";
import { ClientModule } from "../client/client.module.js";
import { EventsModule } from "../events/events.module.js";
import { FeatureModule } from "../feature/feature.module.js";
import { FrpModule } from "../frp/frp.module.js";
import { JobModule } from "../job/job.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { ReleaseModule } from "../release/release.module.js";
import { StorageModule } from "../storage/storage.module.js";
import { TailnetModule } from "../tailnet/tailnet.module.js";
import { TaskModule } from "../task/task.module.js";
import { TerminalModule } from "../terminal/terminal.module.js";
import { McpAdminController } from "./mcp-admin.controller.js";
import { McpAdminService } from "./mcp-admin.service.js";
import { McpBuiltinProvider } from "./mcp-builtin-provider.js";
import { McpCatalogService } from "./mcp-catalog.service.js";
import { McpGatewayService } from "./mcp-gateway.service.js";
import { McpProtocolController } from "./mcp-protocol.controller.js";

/** MCP Server 与懒加载 MCP Gateway 模块（ADR-0068 / ADR-0073）。 */
@Module({
	imports: [
		PrismaModule,
		ClientModule,
		ClientInstallerModule,
		FeatureModule,
		JobModule,
		EventsModule,
		FrpModule,
		StorageModule,
		ReleaseModule,
		TailnetModule,
		TerminalModule,
		AgentRegistryModule,
		TaskModule,
		A2aModule,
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
export class McpModule implements OnModuleInit {
	constructor(
		@Inject(McpBuiltinProvider) private readonly builtin: McpBuiltinProvider,
		@Inject(McpAdminService) private readonly admin: McpAdminService,
	) {}

	onModuleInit(): void {
		this.builtin.bindAdminOps(this.admin);
	}
}
