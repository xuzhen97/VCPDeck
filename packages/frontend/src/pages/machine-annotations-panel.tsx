import type {
	ClientAnnotations,
	ClientAnnotationsInput,
	ClientInfo,
} from "@vcpdeck/shared";
import { VcpDeckApiError } from "@vcpdeck/sdk";
import { Check, Copy, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { useSdk } from "@/api/context";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copyText } from "@/lib/clipboard";

type AddressMode = "unknown" | "none" | "yes";

function addressMode(annotations: ClientAnnotations | undefined): AddressMode {
	if (!annotations) return "unknown";
	const publicAddress = annotations.publicAddress;
	if (publicAddress === null) return "unknown";
	const empty =
		publicAddress.v4.length === 0 &&
		publicAddress.v6.length === 0 &&
		publicAddress.host === null;
	return empty ? "none" : "yes";
}

export function publicAddressText(
	annotations: ClientAnnotations | undefined,
): string {
	if (!annotations) return "未补充";
	const publicAddress = annotations.publicAddress;
	if (publicAddress === null) return "未声明";
	const values = [...publicAddress.v4, ...publicAddress.v6];
	if (publicAddress.host) values.push(publicAddress.host);
	return values.length === 0 ? "无公网地址" : values.join(" · ");
}

function addressStatusBadge(annotations: ClientAnnotations | undefined): {
	label: string;
	tone: "success" | "warning" | "neutral";
} {
	if (!annotations) return { label: "待补充", tone: "neutral" };
	if (annotations.publicAddress === null) return { label: "未声明公网", tone: "warning" };
	return addressMode(annotations) === "none"
		? { label: "无公网", tone: "neutral" }
		: { label: "已声明", tone: "success" };
}

function linesToAddresses(value: string): string[] {
	return value
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

function trimOrNull(value: string): string | null {
	const trimmed = value.trim();
	return trimmed.length === 0 ? null : trimmed;
}

export type AnnotationsPanelMode = "all" | "notes" | "publicAddress";

const PANEL_META: Record<
	AnnotationsPanelMode,
	{
		title: string;
		subtitle: string;
		dialogTitle: string;
		dialogDescription: string;
	}
> = {
	all: {
		title: "公网与注解",
		subtitle: "操作者声明，未自动验证；不要填写密码、密钥或令牌。",
		dialogTitle: "编辑公网与注解",
		dialogDescription:
			"这些内容由操作者维护，不会随 Client 重连被覆盖；未验证可达性。",
	},
	notes: {
		title: "备注",
		subtitle: "操作者维护，不会随 Client 重连被覆盖；不要填写密码、密钥或令牌。",
		dialogTitle: "编辑备注",
		dialogDescription:
			"这些内容由操作者维护，不会随 Client 重连被覆盖；不要填写密码或密钥。",
	},
	publicAddress: {
		title: "公网地址",
		subtitle: "操作者声明，未自动验证可达性；不与 Tailnet 或 FRP 映射混同。",
		dialogTitle: "编辑公网地址",
		dialogDescription:
			"这些内容由操作者声明，不会随 Client 重连被覆盖；未验证可达性。",
	},
};

/** 机器详情页的公网地址与操作者备注（ADR-0055）。 */
export function MachineAnnotationsPanel({
	client,
	mode = "all",
	onUpdated,
}: {
	client: ClientInfo;
	mode?: AnnotationsPanelMode;
	onUpdated?: (updated: ClientInfo) => void;
}) {
	const sdk = useSdk();
	const [annotations, setAnnotations] = useState<ClientAnnotations | undefined>(
		client.annotations,
	);
	const [open, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [copyError, setCopyError] = useState(false);
	const meta = PANEL_META[mode];
	const badge = addressStatusBadge(annotations);
	const hasAddresses = addressMode(annotations) === "yes";
	const addressText = publicAddressText(annotations);

	// Server 是注解权威；父级 10s 轮询刷新后同步展示。
	useEffect(() => {
		setAnnotations(client.annotations);
	}, [client.annotations]);

	async function handleCopyAddress() {
		if (!hasAddresses) return;
		setCopyError(false);
		try {
			await copyText(addressText);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			setCopyError(true);
		}
	}

	async function save(input: ClientAnnotationsInput) {
		setSaving(true);
		setError(null);
		try {
			const updated = await sdk.clients.updateAnnotations(
				client.clientId,
				input,
			);
			setAnnotations(updated.annotations);
			onUpdated?.(updated);
			setOpen(false);
		} catch (cause) {
			setError(
				cause instanceof VcpDeckApiError && cause.status === 400
					? "注解格式不合法，请检查地址、域名和长度"
					: "保存失败，请重试",
			);
		} finally {
			setSaving(false);
		}
	}

	function startEdit() {
		setError(null);
		setOpen(true);
	}

	return (
		<Card>
			<CardHeader className="flex flex-row items-start justify-between gap-4 pb-4">
				<div>
					<div className="flex flex-wrap items-center gap-2">
						<CardTitle>{meta.title}</CardTitle>
						{mode !== "notes" && (
							<StatusChip label={badge.label} tone={badge.tone} />
						)}
					</div>
					<p className="mt-1 text-sm text-muted-foreground">{meta.subtitle}</p>
				</div>
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={startEdit}
				>
					<Pencil className="size-4" />
					编辑
				</Button>
			</CardHeader>
			<CardContent className="space-y-3 text-sm">
				{mode !== "notes" && (
					<div className="flex flex-wrap items-center gap-2.5">
						<span className="text-muted-foreground">公网地址</span>
						{hasAddresses ? (
							<div className="flex flex-wrap items-center gap-2">
								<code
									data-testid="machine-public-address"
									className="rounded-md border border-border/60 bg-secondary/40 px-2.5 py-1 font-mono text-sm text-foreground"
								>
									{addressText}
								</code>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									aria-label="复制公网地址"
									className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
									onClick={() => void handleCopyAddress()}
								>
									{copied ? (
										<>
											<Check className="size-3.5 text-emerald-500" />
											已复制
										</>
									) : (
										<>
											<Copy className="size-3.5" />
											复制
										</>
									)}
								</Button>
								{copyError && (
									<span className="text-xs text-destructive">复制失败</span>
								)}
							</div>
						) : (
							<span
								data-testid="machine-public-address"
								className="text-muted-foreground"
							>
								{addressText}
							</span>
						)}
					</div>
				)}
				{mode !== "publicAddress" && (
					<div>
						{mode === "all" && (
							<span className="text-muted-foreground">备注</span>
						)}
						<p
							data-testid="machine-notes"
							className={`${mode === "all" ? "mt-1 " : ""}whitespace-pre-wrap`}
						>
							{annotations?.notes ?? "未填写"}
						</p>
					</div>
				)}
				{annotations && (
					<p className="text-xs text-muted-foreground">
						更新于 {new Date(annotations.updatedAt).toLocaleString()}
						{mode !== "notes" ? " · 声明值不代表端口可达" : ""}
					</p>
				)}
			</CardContent>
			<Dialog
				open={open}
				onOpenChange={(next) => {
					setOpen(next);
					if (!next) setError(null);
				}}
			>
				<DialogContent className="max-h-[85vh] overflow-y-auto">
					<DialogTitle>{meta.dialogTitle}</DialogTitle>
					<DialogDescription>{meta.dialogDescription}</DialogDescription>
					<AnnotationsForm
						key={`${mode}:${annotations?.updatedAt ?? "empty"}:${open}`}
						mode={mode}
						initial={annotations}
						saving={saving}
						error={error}
						onCancel={() => setOpen(false)}
						onSave={(input) => void save(input)}
					/>
				</DialogContent>
			</Dialog>
		</Card>
	);
}

function AnnotationsForm({
	mode: panelMode,
	initial,
	saving,
	error,
	onCancel,
	onSave,
}: {
	mode: AnnotationsPanelMode;
	initial: ClientAnnotations | undefined;
	saving: boolean;
	error: string | null;
	onCancel: () => void;
	onSave: (input: ClientAnnotationsInput) => void;
}) {
	const [addressModeValue, setAddressModeValue] = useState<AddressMode>(() =>
		addressMode(initial),
	);
	const [v4, setV4] = useState(initial?.publicAddress?.v4.join("\n") ?? "");
	const [v6, setV6] = useState(initial?.publicAddress?.v6.join("\n") ?? "");
	const [host, setHost] = useState(initial?.publicAddress?.host ?? "");
	const [notes, setNotes] = useState(initial?.notes ?? "");
	const [formError, setFormError] = useState<string | null>(null);

	function submit() {
		if (panelMode === "notes") {
			onSave({
				publicAddress: initial?.publicAddress ?? null,
				notes: trimOrNull(notes),
			});
			return;
		}
		const v4Values = linesToAddresses(v4);
		const v6Values = linesToAddresses(v6);
		const hostValue = trimOrNull(host);
		if (
			addressModeValue === "yes" &&
			v4Values.length === 0 &&
			v6Values.length === 0 &&
			hostValue === null
		) {
			setFormError(
				"请至少填写一个 IPv4、IPv6 或域名；如果确实没有公网地址，请选择“没有公网地址”。",
			);
			return;
		}
		setFormError(null);
		const publicAddress =
			addressModeValue === "unknown"
				? null
				: addressModeValue === "none"
					? { v4: [], v6: [], host: null }
					: { v4: v4Values, v6: v6Values, host: hostValue };
		onSave({
			publicAddress,
			notes:
				panelMode === "publicAddress"
					? (initial?.notes ?? null)
					: trimOrNull(notes),
		});
	}

	return (
		<div className="mt-5 space-y-4">
			{panelMode !== "notes" && (
				<>
					<div className="space-y-2">
						<Label htmlFor="annotation-address-mode">公网地址类型</Label>
						<select
							id="annotation-address-mode"
							aria-label="公网地址类型"
							className="h-11 w-full rounded-lg border border-input bg-background/60 px-3"
							value={addressModeValue}
							onChange={(event) =>
								setAddressModeValue(event.target.value as AddressMode)
							}
						>
							<option value="unknown">未声明</option>
							<option value="none">没有公网地址</option>
							<option value="yes">有公网地址</option>
						</select>
					</div>
					{addressModeValue === "yes" && (
						<>
							<div className="space-y-2">
								<Label htmlFor="annotation-ipv4">公网 IPv4</Label>
								<textarea
									id="annotation-ipv4"
									aria-label="公网 IPv4"
									rows={2}
									className="w-full rounded-lg border border-input bg-background/60 p-3 font-mono text-sm"
									value={v4}
									onChange={(event) => setV4(event.target.value)}
									placeholder="每行一个，例如 1.2.3.4"
								/>
							</div>
							<div className="space-y-2">
								<Label htmlFor="annotation-ipv6">公网 IPv6</Label>
								<textarea
									id="annotation-ipv6"
									aria-label="公网 IPv6"
									rows={2}
									className="w-full rounded-lg border border-input bg-background/60 p-3 font-mono text-sm"
									value={v6}
									onChange={(event) => setV6(event.target.value)}
									placeholder="每行一个，例如 2001:db8::1"
								/>
							</div>
							<div className="space-y-2">
								<Label htmlFor="annotation-host">公网域名</Label>
								<Input
									id="annotation-host"
									aria-label="公网域名"
									value={host}
									onChange={(event) => setHost(event.target.value)}
									placeholder="例如 nas.example.com"
								/>
							</div>
						</>
					)}
				</>
			)}
			{panelMode !== "publicAddress" && (
				<div className="space-y-2">
					<Label htmlFor="annotation-notes">备注</Label>
					<textarea
						id="annotation-notes"
						aria-label="备注"
						rows={4}
						className="w-full rounded-lg border border-input bg-background/60 p-3 text-sm"
						value={notes}
						onChange={(event) => setNotes(event.target.value)}
						placeholder="动态 IP、NAT、端口限制、位置、维护窗口等；不要填写密码或密钥"
					/>
				</div>
			)}
			{(formError || error) && (
				<p role="alert" className="text-sm text-destructive">
					{formError ?? error}
				</p>
			)}
			<div className="flex justify-end gap-2">
				<Button
					type="button"
					variant="outline"
					onClick={onCancel}
					disabled={saving}
				>
					取消
				</Button>
				<Button type="button" onClick={submit} disabled={saving}>
					{saving ? "保存中…" : "保存"}
				</Button>
			</div>
		</div>
	);
}
