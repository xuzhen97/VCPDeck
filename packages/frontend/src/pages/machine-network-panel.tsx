import type { ClientInfo } from "@vcpdeck/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MachineAnnotationsPanel } from "./machine-annotations-panel";
import { MachineTailnetPanel } from "./machine-tailnet-panel";

/**
 * 机器「网络」工作区面板。
 *
 * 采用全宽上下堆叠展示静态公网声明（ADR-0055）与 Tailnet 私网观测/操作（ADR-0062），
 * 各自保持独立的权威来源与写入操作；FRP 端口映射由独立「映射」Tab 承担。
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
	);
}
