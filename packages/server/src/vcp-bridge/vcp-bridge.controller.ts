import {
	BadRequestException,
	Body,
	Controller,
	Delete,
	Get,
	HttpException,
	Inject,
	Param,
	Patch,
	Post,
	Put,
	Query,
} from "@nestjs/common";
import {
	VCP_BRIDGE_ERROR_CODES,
	VcpBridgeProtocolError,
	type ActorContext,
} from "@vcpdeck/shared";
import { Actor } from "../auth/actor.decorator.js";
import { VcpBridgeService } from "./vcp-bridge.service.js";

function mapVcpBridgeError(error: unknown): HttpException {
	if (error instanceof VcpBridgeProtocolError) {
		return new BadRequestException({
			code: VCP_BRIDGE_ERROR_CODES.PROTOCOL_INVALID,
			message: error.message,
		});
	}
	if (error instanceof HttpException) return error;
	const err = error as { code?: string; message?: string; statusCode?: number };
	const status =
		typeof err.statusCode === "number" &&
		err.statusCode >= 400 &&
		err.statusCode <= 599
			? err.statusCode
			: 400;
	return new HttpException(
		{
			code: err.code || VCP_BRIDGE_ERROR_CODES.UPSTREAM_FAILED,
			message: err.message || "VCPBridge 请求失败",
		},
		status,
	);
}

function parseOptionalPage(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const n = Number.parseInt(raw, 10);
	return Number.isInteger(n) && n >= 1 ? n : fallback;
}

function parseOptionalPageSize(raw: string | undefined): number {
	if (!raw) return 20;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n)) return 20;
	return Math.min(100, Math.max(1, n));
}

function parseOptionalBoundedInt(
	raw: string | undefined,
	min: number,
	max: number,
): number | undefined {
	if (!raw) return undefined;
	const n = Number.parseInt(raw, 10);
	if (!Number.isInteger(n)) return undefined;
	return Math.min(max, Math.max(min, n));
}

/** VCPToolBox 记忆与 OneRing 控制面 REST 接口（ADR-0077）。 */
@Controller("api/vcp-bridge")
export class VcpBridgeController {
	constructor(
		@Inject(VcpBridgeService)
		private readonly vcpBridge: VcpBridgeService,
	) {}

	@Get("config")
	async getConfig(@Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.getConfig(actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Put("config")
	async updateConfig(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.updateConfig(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("probe")
	async probeHealth(@Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.probeHealth(actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("agents")
	async listAgents(
		@Query("page") page?: string,
		@Query("pageSize") pageSize?: string,
		@Query("enabledOnly") enabledOnly?: string,
		@Query("q") q?: string,
		@Actor() actor?: ActorContext,
	) {
		try {
			return await this.vcpBridge.listAgents(
				{
					page: parseOptionalPage(page, 1),
					pageSize: parseOptionalPageSize(pageSize),
					enabledOnly: enabledOnly === "true",
					q,
				},
				actor,
			);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("agents/:idOrName")
	async getAgent(
		@Param("idOrName") idOrName: string,
		@Actor() actor?: ActorContext,
	) {
		try {
			return await this.vcpBridge.getAgent(idOrName, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("agents")
	async createAgent(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.createAgent(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Patch("agents/:idOrName")
	async updateAgent(
		@Param("idOrName") idOrName: string,
		@Body() body: unknown,
		@Actor() actor?: ActorContext,
	) {
		try {
			return await this.vcpBridge.updateAgent(idOrName, body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Delete("agents/:idOrName")
	async deleteAgent(
		@Param("idOrName") idOrName: string,
		@Actor() actor?: ActorContext,
	) {
		try {
			return await this.vcpBridge.deleteAgent(idOrName, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("memory/search")
	async searchMemory(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.searchMemory(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("diary")
	async writeDiary(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.writeDiary(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("onering/:agentName")
	async readOneRing(
		@Param("agentName") agentName: string,
		@Query("limit") limit?: string,
		@Query("sinceId") sinceId?: string,
		@Query("excludeSource") excludeSource?: string,
		@Actor() actor?: ActorContext,
	) {
		try {
			return await this.vcpBridge.readOneRing(
				{
					agentName,
					...(limit !== undefined
						? { limit: parseOptionalBoundedInt(limit, 1, 50) }
						: {}),
					...(sinceId !== undefined
						? { sinceId: parseOptionalBoundedInt(sinceId, 0, Number.MAX_SAFE_INTEGER) }
						: {}),
					...(excludeSource !== undefined && excludeSource.trim()
						? { excludeSource: excludeSource.trim() }
						: {}),
				},
				actor,
			);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("onering/sync")
	async recordOneRing(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.recordOneRing(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("plugins")
	async listPlugins(@Query("refresh") refresh?: string) {
		try {
			return await this.vcpBridge.listHumanPlugins({
				refresh: refresh === "true" || refresh === "1",
			});
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Post("plugins/call")
	async callPlugin(@Body() body: unknown, @Actor() actor?: ActorContext) {
		try {
			return await this.vcpBridge.callHumanPlugin(body, actor);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("skills")
	async listSkills(@Query("refresh") refresh?: string) {
		try {
			return await this.vcpBridge.listSkills({
				refresh: refresh === "true" || refresh === "1",
			});
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("skills/:name")
	async getSkill(@Param("name") name: string) {
		try {
			return await this.vcpBridge.getSkill(name);
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}

	@Get("skills/:name/file")
	async readSkillFile(
		@Param("name") name: string,
		@Query("path") relPath?: string,
	) {
		try {
			return await this.vcpBridge.readSkillFile(name, relPath ?? "");
		} catch (error) {
			throw mapVcpBridgeError(error);
		}
	}
}
