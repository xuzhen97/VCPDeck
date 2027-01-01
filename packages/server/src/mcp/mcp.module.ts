import { Inject, Module, Optional, forwardRef, type OnModuleInit } from "@nestjs/common";
import { A2aModule } from "../a2a/a2a.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { AgentRegistryModule } from "../agent-registry/agent-registry.module.js";
import { ClientInstallerModule } from "../client-installer/client-installer.module.js";
import { ClientModule } from "../client/client.module.js";
import { EventsModule } from "../events/events.module.js";
import { FeatureModule } from "../feature/feature.module.js";
import { FrpModule } from "../frp/frp.module.js";
import { JobModule } from "../job/job.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { ProxyModule } from "../proxy/proxy.module.js";
import { ProxyService } from "../proxy/proxy.service.js";
import { ProjectForgeModule } from "../projectforge/projectforge.module.js";
import { VcpBridgeModule } from "../vcp-bridge/vcp-bridge.module.js";
import { EventBusModule } from "../event-bus/event-bus.module.js";
import { NotificationModule } from "../notification/notification.module.js";
import { LlmProviderModule } from "../llm-provider/llm-provider.module.js";
import { BuiltinAgentModule } from "../builtin-agent/builtin-agent.module.js";
import { SolidifiedScriptModule } from "../solidified-script/solidified-script.module.js";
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
import { McpOAuthAdminController } from "./oauth/mcp-oauth-admin.controller.js";
import { McpOAuthGoogleService } from "./oauth/mcp-oauth-google.service.js";
import { McpOAuthWellKnownController } from "./oauth/mcp-oauth-well-known.controller.js";
import { McpOAuthController } from "./oauth/mcp-oauth.controller.js";
import { McpOAuthService } from "./oauth/mcp-oauth.service.js";

/** MCP Server 与懒加载 MCP Gateway 模块（ADR-0068 / ADR-0073 / ADR-0075）。 */
@Module({
	imports: [
		PrismaModule,
		AuthModule,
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
		ProxyModule,
		ProjectForgeModule,
		VcpBridgeModule,
		EventBusModule,
		NotificationModule,
		LlmProviderModule,
		SolidifiedScriptModule,
		forwardRef(() => BuiltinAgentModule),
	],
	controllers: [
		McpProtocolController,
		McpAdminController,
		McpOAuthWellKnownController,
		McpOAuthController,
		McpOAuthAdminController,
	],
	providers: [
		McpBuiltinProvider,
		McpCatalogService,
		McpGatewayService,
		McpAdminService,
		McpOAuthService,
		McpOAuthGoogleService,
	],
	exports: [McpAdminService, McpGatewayService, McpCatalogService, McpOAuthService],
})
export class McpModule implements OnModuleInit {
	constructor(
		@Inject(McpBuiltinProvider) private readonly builtin: McpBuiltinProvider,
		@Inject(McpAdminService) private readonly admin: McpAdminService,
		@Optional() @Inject(McpCatalogService) private readonly catalog?: McpCatalogService,
		@Optional() @Inject(ProxyService) private readonly proxies?: ProxyService,
	) {}

	onModuleInit(): void {
		this.builtin.bindAdminOps(this.admin);
		if (this.proxies && this.catalog) {
			const catalog = this.catalog;
			this.proxies.registerInvalidator((proxyId) =>
				catalog.invalidateByProxyId(proxyId),
			);
		}
	}
}
