import { Module } from "@nestjs/common";
import { EventBusModule } from "../event-bus/event-bus.module.js";
import { EventsModule } from "../events/events.module.js";
import { FeatureModule } from "../feature/feature.module.js";
import { JobModule } from "../job/job.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { SolidifiedScriptController } from "./solidified-script.controller.js";
import { SolidifiedScriptService } from "./solidified-script.service.js";

@Module({
	imports: [
		PrismaModule,
		JobModule,
		EventsModule,
		FeatureModule,
		EventBusModule,
	],
	controllers: [SolidifiedScriptController],
	providers: [SolidifiedScriptService],
	exports: [SolidifiedScriptService],
})
export class SolidifiedScriptModule {}
