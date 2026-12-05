import { Module } from "@nestjs/common";
import { ClientService } from "./client.service.js";
import { PrismaModule } from "../prisma/prisma.module.js";
import { GitSshModule } from "../git-ssh/git-ssh.module.js";

@Module({
  imports: [PrismaModule, GitSshModule],
  providers: [ClientService],
  exports: [ClientService],
})
export class ClientModule {}
