import {
	Inject,
	Module,
	forwardRef,
	type OnModuleInit,
} from "@nestjs/common";
import { EventBusModule } from "../event-bus/event-bus.module.js";
import { EventsModule } from "../events/events.module.js";
import { FeatureModule } from "../feature/feature.module.js";
import { JobModule } from "../job/job.module.js";
import { LlmProviderModule } from "../llm-provider/llm-provider.module.js";
import { McpModule } from "../mcp/mcp.module.js";
import { NotificationModule } from "../notification/notification.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { SolidifiedScriptModule } from "../solidified-script/solidified-script.module.js";
import { TaskDispatchService } from "../task/task-dispatch.service.js";
import { TaskModule } from "../task/task.module.js";
import { BuiltinAgentRuntimeService } from "./builtin-agent-runtime.service.js";
import { BuiltinAgentSchedulerService } from "./builtin-agent-scheduler.service.js";
import { BuiltinAgentController } from "./builtin-agent.controller.js";
import { BuiltinAgentService } from "./builtin-agent.service.js";

@Module({
	imports: [
		PrismaModule,
		LlmProviderModule,
		SolidifiedScriptModule,
		TaskModule,
		JobModule,
		EventsModule,
		FeatureModule,
		EventBusModule,
		NotificationModule,
		forwardRef(() => McpModule),
	],
	controllers: [BuiltinAgentController],
	providers: [
		BuiltinAgentService,
		BuiltinAgentRuntimeService,
		BuiltinAgentSchedulerService,
	],
	exports: [BuiltinAgentService, BuiltinAgentRuntimeService],
})
export class BuiltinAgentModule implements OnModuleInit {
	constructor(
		@Inject(TaskDispatchService)
		private readonly taskDispatch: TaskDispatchService,
		@Inject(BuiltinAgentRuntimeService)
		private readonly runtime: BuiltinAgentRuntimeService,
	) {}

	onModuleInit(): void {
		this.taskDispatch.bindBuiltinRuntime({
			startTask: (taskId, placement, prompt) =>
				this.runtime.startTask(taskId, placement, prompt),
			steerOrContinue: (taskId, message) =>
				this.runtime.steerOrContinue(taskId, message),
			cancelTask: (taskId) => this.runtime.cancelTask(taskId),
		});
	}
}
