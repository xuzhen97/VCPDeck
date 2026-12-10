import { Module, forwardRef } from "@nestjs/common";
import { ClientGateway } from "./client.gateway.js";
import { AppGateway } from "./app.gateway.js";
import { EventsController } from "./events.controller.js";
import { ClientModule } from "../client/client.module.js";
import { JobModule } from "../job/job.module.js";
import { FileModule } from "../file/file.module.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { FrpModule } from "../frp/frp.module.js";
import { StorageModule } from "../storage/storage.module.js";
import { TerminalModule } from "../terminal/terminal.module.js";
import { ReleaseModule } from "../release/release.module.js";
import { GitSshModule } from "../git-ssh/git-ssh.module.js";
import { TaskModule } from "../task/task.module.js";
import { TailnetModule } from "../tailnet/tailnet.module.js";
import { TailnetController } from "../tailnet/tailnet.controller.js";
import { ProjectForgeModule } from "../projectforge/projectforge.module.js";
import { EventBusModule } from "../event-bus/event-bus.module.js";

@Module({
	imports: [
		ClientModule,
		JobModule,
		FileModule,
		PrismaModule,
		StorageModule,
		forwardRef(() => FrpModule),
		forwardRef(() => ReleaseModule),
		TerminalModule,
		GitSshModule,
		TaskModule,
		TailnetModule,
		ProjectForgeModule,
		EventBusModule,
	],
	providers: [ClientGateway, AppGateway],
	exports: [ClientGateway],
	controllers: [EventsController, TailnetController],
})
export class EventsModule {}
