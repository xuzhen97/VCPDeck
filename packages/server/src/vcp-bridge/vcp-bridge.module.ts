import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module.js";
import { ProxyModule } from "../proxy/proxy.module.js";
import { VcpBridgeController } from "./vcp-bridge.controller.js";
import { VcpBridgeService } from "./vcp-bridge.service.js";

/** VCPToolBox 记忆（RiverMemo / DailyNote）与 OneRing 桥接模块（ADR-0077）。 */
@Module({
	imports: [PrismaModule, ProxyModule],
	controllers: [VcpBridgeController],
	providers: [VcpBridgeService],
	exports: [VcpBridgeService],
})
export class VcpBridgeModule {}
