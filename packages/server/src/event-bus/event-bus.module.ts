import { Module, forwardRef } from "@nestjs/common";
import { A2aModule } from "../a2a/a2a.module.js";
import { NotificationModule } from "../notification/notification.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { A2aDispatcher } from "./dispatchers/a2a.dispatcher.js";
import { NotificationDispatcher } from "./dispatchers/notification.dispatcher.js";
import { WebhookDispatcher } from "./dispatchers/webhook.dispatcher.js";
import { EventBusController } from "./event-bus.controller.js";
import { EventBusService } from "./event-bus.service.js";
import { EventDeliveryWorker } from "./event-delivery.worker.js";
import { EventProbesService } from "./event-probes.service.js";

@Module({
	imports: [PrismaModule, forwardRef(() => A2aModule), NotificationModule],
	controllers: [EventBusController],
	providers: [
		EventBusService,
		A2aDispatcher,
		WebhookDispatcher,
		NotificationDispatcher,
		EventDeliveryWorker,
		EventProbesService,
	],
	exports: [EventBusService, EventProbesService],
})
export class EventBusModule {}
