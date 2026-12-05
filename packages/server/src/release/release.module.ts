import { Module } from "@nestjs/common";
import { ReleaseController } from "./release.controller.js";
import { ReleaseService } from "./release.service.js";
import { ReleaseOrchestrator } from "./release.orchestrator.js";
import { GatewayUpdateChannel } from "./update-channel.js";
import { LauncherHttpClient } from "./launcher-client.js";
import { StatusController } from "./status.controller.js";
import { JobModule } from "../job/job.module.js";
import { ClientModule } from "../client/client.module.js";
import { StorageModule } from "../storage/storage.module.js";
import { ReleaseUploadController } from "./release-upload.controller.js";
import { ReleaseUploadService } from "./release-upload.service.js";
import { ReleaseCleanupController } from "./release-cleanup.controller.js";
import { ReleaseCleanupService } from "./release-cleanup.service.js";
import { ReleaseCatchUpService } from "./release-catch-up.service.js";
import { ReleaseBuildAssetsService } from "./release-build-assets.service.js";
import {
	ReleaseBuildAssetsController,
	ReleaseSigningController,
} from "./release-signing.controller.js";

@Module({
	imports: [JobModule, ClientModule, StorageModule],
	controllers: [
		ReleaseController,
		ReleaseUploadController,
		ReleaseCleanupController,
		ReleaseSigningController,
		ReleaseBuildAssetsController,
		StatusController,
	],
	providers: [
		ReleaseService,
		ReleaseUploadService,
		ReleaseCleanupService,
		ReleaseCatchUpService,
		ReleaseBuildAssetsService,
		ReleaseOrchestrator,
		GatewayUpdateChannel,
		LauncherHttpClient,
	],
	exports: [
		ReleaseService,
		ReleaseCleanupService,
		ReleaseBuildAssetsService,
		ReleaseOrchestrator,
		GatewayUpdateChannel,
	],
})
export class ReleaseModule {}
