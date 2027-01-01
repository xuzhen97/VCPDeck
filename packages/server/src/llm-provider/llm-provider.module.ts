import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module.js";
import { ProxyModule } from "../proxy/proxy.module.js";
import { LlmProviderController } from "./llm-provider.controller.js";
import { LlmProviderService } from "./llm-provider.service.js";

@Module({
	imports: [PrismaModule, ProxyModule],
	controllers: [LlmProviderController],
	providers: [LlmProviderService],
	exports: [LlmProviderService],
})
export class LlmProviderModule {}
