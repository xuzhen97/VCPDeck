import { Module } from "@nestjs/common";
import { ProxyModule } from "../proxy/proxy.module.js";
import { NotificationController } from "./notification.controller.js";
import { NotificationService } from "./notification.service.js";
import { NotificationProviderRegistry } from "./providers/notification-provider.registry.js";

@Module({
	imports: [ProxyModule],
	controllers: [NotificationController],
	providers: [NotificationProviderRegistry, NotificationService],
	exports: [NotificationProviderRegistry, NotificationService],
})
export class NotificationModule {}
