import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module.js";
import { StorageService } from "./storage.service.js";
import { StorageController } from "./storage.controller.js";
import { AliyunDriveController } from "./aliyundrive.controller.js";
import { StorageShareService } from "./storage-share.service.js";
import { StorageShareController } from "./storage-share.controller.js";
import { PublicStorageShareController } from "./public-storage-share.controller.js";
import { StorageResourceService } from "./storage-resource.service.js";
import { StorageResourceController } from "./storage-resource.controller.js";

@Module({
	imports: [PrismaModule],
	providers: [StorageService, StorageShareService, StorageResourceService],
	controllers: [
		StorageController,
		StorageResourceController,
		AliyunDriveController,
		StorageShareController,
		PublicStorageShareController,
	],
	exports: [StorageService, StorageShareService, StorageResourceService],
})
export class StorageModule {}
