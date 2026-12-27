import type { ClientInfo } from "@vcpdeck/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FrpPanel } from "@/pages/frp-panel";
import { MachineAnnotationsPanel } from "./machine-annotations-panel";
import { MachineTailnetPanel } from "./machine-tailnet-panel";

/**
 * 机器「网络」工作区面板。
 *
 * 将静态公网声明（ADR-0055）、Tailnet 私网观测与操作（ADR-0062）
 * 及 FRP 端口映射聚合在同一页，但各区块的权威来源与写入操作保持独立。
 */
export function MachineNetworkPanel({
	client,
	clientId,
	onAnnotationsUpdated,
}: {
	client: ClientInfo | null;
	clientId: string;
	onAnnotationsUpdated?: (updated: ClientInfo) => void;
}) {
	return (
		<div className="space-y-4">
			<div className="grid items-start gap-4 xl:grid-cols-2">
				{client ? (
					<MachineAnnotationsPanel
						client={client}
						mode="publicAddress"
						onUpdated={onAnnotationsUpdated}
					/>
				) : (
					<Card>
						<CardHeader className="pb-4">
							<CardTitle>公网地址</CardTitle>
						</CardHeader>
						<CardContent className="text-sm text-muted-foreground">
							未读取到机器持久化档案，暂无法查看或编辑公网地址声明。
						</CardContent>
					</Card>
				)}
				<MachineTailnetPanel clientId={clientId} />
			</div>
			{client?.online ? (
				<FrpPanel clientId={clientId} />
			) : (
				<Card>
					<CardHeader className="pb-3">
						<CardTitle>机器映射</CardTitle>
					</CardHeader>
					<CardContent className="text-sm text-muted-foreground">
						机器当前不在线，暂不支持在机器页操作 FRP 映射；可在左侧「映射」模块查看全部映射记录。
					</CardContent>
				</Card>
			)}
		</div>
	);
}
