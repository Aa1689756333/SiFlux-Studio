import { Alert, App, Button, Form, Input, Popconfirm, Segmented, Select } from "antd";
import { Bug, Pencil, Plus, RefreshCw, Trash2, Workflow } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { ModelEditorModal } from "@/components/model-editor-modal";
import { ChannelHeadersEditor, validateChannelHeaders } from "@/components/channel-headers-editor";
import { cn } from "@/lib/utils";
import { WorkspaceState } from "@/components/layout/workspace-state";
import { PageHeader } from "@/components/layout/workspace-page";
import { applyFetchedChannelModelCatalog, channelConnectionError, channelConnectionSignature, channelModelFetchErrorMessage, requiresSecretKey, withChannels } from "@/lib/channel-config";
import { ensureModelProfilesWithUiDefaults } from "@/lib/model-protocols";
import { fetchRelayModels } from "@/services/api/relay-auth";
import { fetchChannelModels, type ChannelModelFetchResult } from "@/services/api/image";
import { channelHasGenerationCredential, channelHasManagedBeefAPICredential, createModelChannel, defaultBaseUrlForApiFormat, isBuiltinBeefAPIChannel, isBuiltinRelayChannel, normalizeConfigSnapshot, useConfigStore, type AiConfig, type ModelChannel } from "@/stores/use-config-store";
import { ChannelModelSettings } from "./channel-model-settings";
import { RelayKeysModal } from "./relay-keys-modal";
import { refreshModelConfigFromServer } from "@/components/workspace/workspace-bootstrap-hydrator";
import { ModelServiceEditor } from "./model-service-editor";
import { currentModelConnectionReceipt, useModelConnectionTests } from "@/stores/use-model-connection-tests";
import { ModelLogo } from "@/components/model-logo";
import beefTVAppIcon from "../../../../assets/app-icon.png";
import { MODEL_SERVICE_PRESETS, servicePresetFor } from "@/lib/model-service-presets";
import { workspaceCapabilities } from "@/services/workspace-mode";
import { localWorkspaceConfig } from "@/lib/user-session";
import { getLocalModelConfig } from "@/services/api/workspace";
import { commitModelConfig, flushModelConfig, getModelConfigPersistenceState, subscribeModelConfigPersistence, type ModelConfigPersistenceState } from "@/services/model-config-repository";
import { createChannelCatalogRequests } from "@/services/channel-catalog-requests";
import { modelCatalogRequestURL } from "@/lib/model-service-presets";
import { recordChannelDelete, recordChannelDeleteConfirmOpen } from "./model-settings-diagnostics";

// 托管渠道已下线；该分支不会再渲染，仅保留签名所需的结构类型。
type BeefAPIConnectionSummary = { state?: string; balance?: string };

type UserChannelConnection = "openai" | "gemini";
type ChannelSettingsPaneProps = {
    onOpenDiagnostics?: () => void;
    onOpenModels?: () => void;
    onOpenRunningHub?: () => void;
};

function isAbortError(error: unknown) {
    if (!error || typeof error !== "object") return false;
    const candidate = error as { name?: string; code?: string; canceled?: boolean };
    return candidate.name === "AbortError" || candidate.name === "CanceledError" || candidate.code === "ERR_CANCELED" || candidate.canceled === true;
}

// 目录超过这个时长就静默重拉，保证价格与模型不会长期过期。
const RELAY_CATALOG_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function ChannelSettingsPane({ onOpenDiagnostics, onOpenModels, onOpenRunningHub }: ChannelSettingsPaneProps) {
    const { message } = App.useApp();
    const config = useConfigStore((state) => state.config);
    const replaceConfig = useConfigStore((state) => state.replaceConfig);
    const localMode = workspaceCapabilities().local;
    const persistence = useSyncExternalStore(subscribeModelConfigPersistence, getModelConfigPersistenceState, getModelConfigPersistenceState);
    const [syncNote, setSyncNote] = useState<Record<string, { tone: "ok" | "error"; text: string }>>({});
    const [keysOpen, setKeysOpen] = useState(false);
    const catalogSyncedRef = useRef(false);
    const [loadingChannelIds, setLoadingChannelIds] = useState<string[]>([]);
    const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
    const [serviceEditor, setServiceEditor] = useState<ModelChannel | undefined>(undefined);
    const appliedConnectionState = useRef<string | undefined>(undefined);
    const requests = useRef(createChannelCatalogRequests());
    const deleting = useRef(new Set<string>());
    const [deleteFailures, setDeleteFailures] = useState<Record<string, string>>({});
    useEffect(() => () => requests.current.cancelAll(), []);
    const cancelCatalog = (id: string) => {
        requests.current.cancel(id);
        setLoadingChannelIds((items) => items.filter((item) => item !== id));
    };

    const userChannels = config.channels.filter(
        (channel) => channel.scope !== "system" && !isBuiltinBeefAPIChannel(channel),
    );
    const runningHubReady = Boolean(config.runningHub.enabled && config.runningHub.baseUrl.trim() && config.runningHub.apiKey.trim() && config.runningHub.workflowId.trim());

    const updateChannels = (channels: ModelChannel[], baseConfig = config) => {
        replaceConfig(withChannels(baseConfig, channels));
    };

    const updateChannel = (id: string, patch: Partial<ModelChannel>) => {
        cancelCatalog(id);
        updateChannels(
            config.channels.map((channel) => {
                if (channel.id !== id) return channel;
                const models = patch.models ? uniqueModels(patch.models) : channel.models;
                const modelProfiles = patch.modelProfiles !== undefined
                    ? patch.modelProfiles
                    : patch.models && channel.scope !== "system"
                        ? ensureModelProfilesWithUiDefaults(models, channel.modelProfiles, [], channel.apiFormat)
                        : patch.models
                            ? channel.modelProfiles?.filter((item) => models.includes(item.model))
                            : channel.modelProfiles;
                return {
                    ...channel,
                    ...patch,
                    models,
                    modelProfiles,
                };
            }),
        );
    };

    const updateChannelConnection = (channel: ModelChannel, connection: UserChannelConnection) => {
        const apiFormat = connection;
        const defaultBaseUrl = defaultBaseUrlForApiFormat(apiFormat);
        const baseUrl = isKnownDefaultBaseUrl(channel.baseUrl) ? defaultBaseUrl : channel.baseUrl;
        // 渠道只负责连接类型；具体模型能力和请求协议由下方共享能力卡片维护。
        updateChannel(channel.id, { apiFormat, interfaceType: undefined, baseUrl });
    };

    const saveService = async (channel: ModelChannel) => {
        cancelCatalog(channel.id);
        const latest = useConfigStore.getState().config;
        const channels = latest.channels.some((item) => item.id === channel.id)
            ? latest.channels.map((item) => item.id === channel.id ? channel : item)
            : [...latest.channels, channel];
        updateChannels(channels, latest);
        await flushModelConfig();
        const saved = getModelConfigPersistenceState();
        if (saved.status === "error" || saved.dirty) throw new Error(saved.error || "模型服务尚未保存，请重试");
        message.success("模型服务已保存，可在创作页选择模型");
    };

    const closeChannelEditor = () => {
        setEditingChannelId(null);
    };

    const deleteChannel = async (id: string) => {
        if (deleting.current.has(id)) return;
        const latest = useConfigStore.getState().config;
        const channel = latest.channels.find((item) => item.id === id);
        if (channel && (channel.scope === "system" || isBuiltinBeefAPIChannel(channel))) {
            message.warning("系统渠道由管理员维护");
            return;
        }
        deleting.current.add(id);
        cancelCatalog(id);
        const next = withChannels(latest, latest.channels.filter((item) => item.id !== id));
        replaceConfig(next);
        try {
            await commitModelConfig(next);
            await flushModelConfig();
            const saved = getModelConfigPersistenceState();
            if (saved.status === "error" || saved.dirty) throw new Error(saved.error || "删除尚未保存");
            setDeleteFailures((items) => { const next = { ...items }; delete next[id]; return next; });
            recordChannelDelete({ scope: channel?.scope, before: latest.channels.length, after: next.channels.length });
            message.success("渠道已删除并保存");
        } catch (error) {
            const detail = error instanceof Error ? error.message : "保存失败";
            setDeleteFailures((items) => ({ ...items, [id]: `${channel?.name || "渠道"}删除尚未保存：${detail}。请重试，重新加载可能恢复原渠道。` }));
        } finally {
            deleting.current.delete(id);
        }
    };

    const setChannelLoading = (id: string, loading: boolean) => {
        setLoadingChannelIds((items) => (loading ? Array.from(new Set([...items, id])) : items.filter((item) => item !== id)));
    };

    // 目录过期时静默补拉一次：不占用手动拉取的请求状态，也不会被页面卸载取消。
    useEffect(() => {
        if (catalogSyncedRef.current) return;
        catalogSyncedRef.current = true;
        const relay = useConfigStore.getState().config.channels.find((item) => isBuiltinRelayChannel(item));
        if (!relay || !relay.modelsSynced) return;
        const catalog = relay.relayCatalog;
        const fresh = catalog?.version === 5 && typeof catalog.fetchedAt === "number" && Date.now() - catalog.fetchedAt < RELAY_CATALOG_MAX_AGE_MS;
        if (fresh) return;
        if (!channelHasGenerationCredential(relay) && !relay.apiKey?.trim()) return;
        void (async () => {
            try {
                const catalog = await fetchRelayModels();
                const models = catalog.models.filter(Boolean);
                if (!models.length) return;
                const latest = useConfigStore.getState().config;
                updateChannels(
                    latest.channels.map((item) => (item.id === relay.id
                        ? { ...item, models, modelsSynced: true, relayCatalog: { version: 5, fetchedAt: Date.now(), groups: catalog.groups, prices: catalog.prices, metas: catalog.metas } }
                        : item)),
                    latest,
                );
            } catch {
                // 自动同步失败保持静默，用户仍可手动点「拉取模型」。
            }
        })();
    }, []);
    const refreshChannelModels = async (channel: ModelChannel) => {
        const connectionError = channelConnectionError(channel, null);
        if (connectionError) {
            message.error(`${channel.name || "当前渠道"}：${connectionError}`);
            return;
        }
        setChannelLoading(channel.id, true);
        setSyncNote((notes) => ({ ...notes, [channel.id]: { tone: "ok", text: "正在拉取模型…" } }));
        const request = requests.current.start(channel.id);
        try {
            // 内置服务由后端凭已保存的密钥直连服务端，避免浏览器跨域影响。
            const relayCatalog = isBuiltinRelayChannel(channel) ? await fetchRelayModels(true, request.signal) : null;
            const relayModels = relayCatalog ? relayCatalog.models.filter(Boolean) : null;
            const result = relayModels ? null : await fetchChannelModels(channel, true, request.signal);
            const fetchedModels = relayModels ?? result?.models ?? [];
            if (!requests.current.current(channel.id, request)) return;
            if (!fetchedModels.length) {
                message.warning(`${channel.name || "当前渠道"}未返回模型，已保留现有手工模型`);
                return;
            }
            const latestConfig = useConfigStore.getState().config;
            const latestChannel = latestConfig.channels.find((item) => item.id === channel.id);
            if (!latestChannel) return;
            if (channelConnectionSignature(latestChannel) !== channelConnectionSignature(channel)) {
                message.warning(`${latestChannel.name || "当前渠道"}的连接配置已改变，已忽略旧的拉取结果`);
                return;
            }
            updateChannels(
                latestConfig.channels.map((item) => (item.id === channel.id
                    ? relayModels
                        ? { ...item, models: relayModels, modelsSynced: true, relayCatalog: relayCatalog ? { version: 5, fetchedAt: Date.now(), groups: relayCatalog.groups, prices: relayCatalog.prices, metas: relayCatalog.metas } : item.relayCatalog }
                        : { ...applyFetchedChannelModelCatalog(item, result!), modelsSynced: true }
                    : item)),
                latestConfig,
            );
            setSyncNote((notes) => ({ ...notes, [channel.id]: { tone: "ok", text: `已更新，共 ${fetchedModels.length} 个模型` } }));
            message.success(`${latestChannel.name || "当前渠道"}模型列表已更新`);
        } catch (error) {
            // 主动取消不是失败：清掉提示，不写错误状态。
            if (isAbortError(error) || !requests.current.current(channel.id, request)) {
                setSyncNote((notes) => {
                    const next = { ...notes };
                    delete next[channel.id];
                    return next;
                });
                return;
            }
            const reason = channelModelFetchErrorMessage(error);
            setSyncNote((notes) => ({ ...notes, [channel.id]: { tone: "error", text: `拉取失败：${reason}` } }));
            message.error(reason);
        } finally {
            // 成功、失败、取消都要复位加载态，避免按钮卡在「正在拉取…」。
            setChannelLoading(channel.id, false);
            requests.current.finish(channel.id, request);
        }
    };


    return (
        <Form layout="vertical" requiredMark={false}>
            {Object.entries(deleteFailures).map(([id, detail]) => <Alert key={id} type="error" showIcon title={detail} action={<Button onClick={() => void deleteChannel(id)}>重试删除</Button>} />)}
            {onOpenRunningHub ? (
                <section className="settings-section mb-3">
                    <div className="mb-3">
                        <h3 className="text-sm font-semibold">个人工作流渠道</h3>
                        <p className="mt-1 text-xs text-foreground/55">RunningHub 使用独立的云端工作流参数与执行通道。</p>
                    </div>
                    <div className="grid gap-2 lg:grid-cols-2">
                        {onOpenRunningHub ? (
                            <WorkflowChannelEntry
                                icon={<Workflow className="size-4" />}
                                title="RunningHub"
                                description="云端工作流和 RunningHub App"
                                status={runningHubReady ? `${config.runningHub.workflows.length} 个工作流已配置` : config.runningHub.enabled ? "待完成连接和工作流配置" : "未启用"}
                                ready={runningHubReady}
                                onOpen={onOpenRunningHub}
                            />
                        ) : null}
                    </div>
                </section>
            ) : null}
            {userChannels.length ? (
                <div className="settings-channel-list space-y-2">
                    {userChannels.map((channel) => {
                        const editing = editingChannelId === channel.id;
                        // 列表已过滤掉内置托管渠道，此行的托管分支恒不成立。
                        const builtinBeefAPI = false;
                        const onboardingTarget = builtinBeefAPI || isBuiltinRelayChannel(channel) ? "official-channel" : undefined;
                        // The relay ships with the app and the backend re-adds it on every
                        // read, so offering deletion would only hide it until the next load.
                        const pinnedPreset = builtinBeefAPI || isBuiltinRelayChannel(channel);
                        const relayReady = channelHasGenerationCredential(channel) || Boolean(channel.apiKey?.trim());
                        return (
                            <section key={channel.id} data-onboarding={onboardingTarget} aria-labelledby={`channel-${channel.id}-title`} className="settings-channel p-2.5 sm:p-3">
                                <div className="mb-2.5 flex flex-wrap items-start justify-between gap-2.5">
                                    <div className="min-w-0 flex-1 basis-52">
                                        {isBuiltinRelayChannel(channel) ? (
                                            <>
                                                <h3 id={`channel-${channel.id}-title`} className="text-sm font-semibold">SiFlux 服务</h3>
                                                <div className="mt-1 flex items-center gap-1.5 text-xs">
                                                    <span className={cn("size-1.5 rounded-full", relayReady ? "bg-emerald-500" : "bg-foreground/30")} aria-hidden />
                                                    <span className={relayReady ? "text-emerald-600" : "text-foreground/50"}>{relayReady ? "已连接" : "未连接"}</span>
                                                </div>
                                                {syncNote[channel.id] ? (
                                                    <div className={cn("mt-1 text-xs", syncNote[channel.id].tone === "error" ? "text-red-500" : "text-foreground/55")} role="status" aria-live="polite">{syncNote[channel.id].text}</div>
                                                ) : null}
                                            </>
                                        ) : (
                                            <>
                                                <h3 id={`channel-${channel.id}-title`} className="flex items-center gap-2 text-sm font-semibold">
                                                    {builtinBeefAPI ? <img src={beefTVAppIcon} alt="" className="size-5 shrink-0 object-contain" draggable={false} /> : <ModelLogo icon={MODEL_SERVICE_PRESETS.find((preset) => preset.id === servicePresetFor(channel))?.icon} size={20} />}
                                                    {builtinBeefAPI ? "BeefTV" : channel.name || "未命名渠道"}
                                                </h3>
                                                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-foreground/55">
                                                    {builtinBeefAPI ? (
                                                        <>
                                                            <span>已保存 {channel.models.length} 个模型</span>
                                                            <span>BeefTV 官方算力渠道，一键连接、开箱即用</span>
                                                        </>
                                                    ) : (
                                                        <span>{channelProtocolLabel(channel)} · 已保存 {channel.models.length} 个模型</span>
                                                    )}
                                                    <ChannelStatus channel={channel} persistence={persistence} connection={null} />
                                                </div>
                                                {!builtinBeefAPI && <p className="mt-1 break-all text-xs text-foreground/50">模型目录地址：{modelCatalogRequestURL(channel)}</p>}
                                            </>
                                        )}
                                    </div>
                                    <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto sm:shrink-0">
                                        {isBuiltinRelayChannel(channel) ? (
                                            <>
                                            <Button className="h-10 sm:h-8" size="small" icon={<RefreshCw className="size-3.5" />} loading={loadingChannelIds.includes(channel.id)} disabled={loadingChannelIds.includes("all") || !relayReady} onClick={() => void refreshChannelModels(channel)}>{loadingChannelIds.includes(channel.id) ? "正在拉取…" : "拉取模型"}</Button>
                                            <Button className="h-10 sm:h-8" size="small" onClick={() => setKeysOpen(true)}>详情</Button>
                                            </>
                                        ) : (
                                            <>
                                        <Button
                                            className="h-10 sm:h-8"
                                            size="small"
                                            icon={<RefreshCw className="size-3.5" />}
                                            loading={loadingChannelIds.includes(channel.id)}
                                            disabled={loadingChannelIds.includes("all")}
                                            onClick={() => void refreshChannelModels(channel)}
                                        >
                                            拉取模型
                                        </Button>
                                        <Button
                                            size="small"
                                            icon={<Pencil className="size-3.5" />}
                                            onClick={() => {
                                                cancelCatalog(channel.id);
                                                if (!builtinBeefAPI) { setServiceEditor(channel); return; }
                                                setEditingChannelId(channel.id);
                                            }}
                                        >
                                            编辑
                                        </Button>
                                            </>
                                        )}
                                        {!pinnedPreset ? (
                                            <Popconfirm title="删除个人模型渠道？" description="该渠道关联的模型选择会同时移除。" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onOpenChange={recordChannelDeleteConfirmOpen} onConfirm={() => deleteChannel(channel.id)}>
                                                    <Button
                                                        title="删除渠道"
                                                        className="size-10 p-0 sm:size-8"
                                                        aria-label={`删除渠道 ${channel.name || "未命名渠道"}`}
                                                        size="small"
                                                        type="text"
                                                        danger
                                                        icon={<Trash2 className="size-3.5" />}
                                                    />
                                            </Popconfirm>
                                        ) : null}
                                    </div>
                                </div>
                                {editing && (
                                    <ModelEditorModal
                                        open
                                        title="编辑自定义渠道"
                                        subtitle={channel.name}
                                        onClose={closeChannelEditor}
                                        footer={
                                            <div className="model-editor-footer">
                                                <span className="text-xs text-foreground/50">{localMode ? "更改实时保存到本地工作区" : "更改实时保存到云端渠道配置"}</span>
                                                <div className="model-editor-footer-actions">
                                                    <Button loading={loadingChannelIds.includes(channel.id)} onClick={() => void refreshChannelModels(channel)}>
                                                        拉取模型
                                                    </Button>
                                                    <Button onClick={closeChannelEditor}>完成</Button>
                                                </div>
                                            </div>
                                        }
                                    >
                                        <div className="model-editor-panel">
                                            <section className="model-editor-section">
                                                <div>
                                                    <h2>连接信息</h2>
                                                    <p className="mt-1 text-xs text-foreground/50">用于拉取模型目录并向当前渠道发起请求。</p>
                                                </div>
                                                <div className="model-editor-connection-fields grid gap-3 sm:grid-cols-2">
                                                    <Form.Item label="渠道名称" htmlFor={`channel-${channel.id}-name`} className="mb-0 sm:col-span-1">
                                                        <Input
                                                            id={`channel-${channel.id}-name`}
                                                            value={channel.name}
                                                            disabled={builtinBeefAPI}
                                                            placeholder="例如：我的 NewAPI"
                                                            onChange={(event) => updateChannel(channel.id, { name: event.target.value })}
                                                            onBlur={(event) => updateChannel(channel.id, { name: event.target.value.trim() || "未命名渠道" })}
                                                        />
                                                    </Form.Item>
                                                    <Form.Item label="目录连接类型" className="mb-0 sm:col-span-1" extra={builtinBeefAPI ? "应用内置适配" : "仅影响模型目录拉取。"}>
                                                        <Segmented<UserChannelConnection>
                                                            block
                                                            disabled={builtinBeefAPI}
                                                            value={channelConnectionMode(channel)}
                                                            options={[
                                                                { label: "OpenAI", value: "openai" },
                                                                { label: "Gemini", value: "gemini" },
                                                            ]}
                                                            onChange={(value) => updateChannelConnection(channel, value)}
                                                        />
                                                    </Form.Item>
                                                    <Form.Item label="Base URL" htmlFor={`channel-${channel.id}-base-url`} className="mb-0 sm:col-span-1">
                                                        <Input
                                                            id={`channel-${channel.id}-base-url`}
                                                            inputMode="url"
                                                            value={channel.baseUrl}
                                                            disabled={builtinBeefAPI}
                                                            placeholder={localMode ? "填写本地服务 Base URL" : "填写云端渠道 Base URL"}
                                                            onChange={(event) => updateChannel(channel.id, { baseUrl: event.target.value })}
                                                            onBlur={(event) => updateChannel(channel.id, { baseUrl: event.target.value.trim().replace(/\/+$/u, "") })}
                                                        />
                                                    </Form.Item>
                                                    {builtinBeefAPI ? (
                                                        <Form.Item label="账号连接" className="mb-0 sm:col-span-2">
                                                            <p className="m-0 text-sm leading-6 text-foreground/80">{"已停用"}</p>
                                                            {null}
                                                        </Form.Item>
                                                    ) : (
                                                        <>
                                                            <Form.Item label="API Key" htmlFor={`channel-${channel.id}-api-key`} className="mb-0 sm:col-span-1">
                                                                <Input.Password
                                                                    id={`channel-${channel.id}-api-key`}
                                                                    autoComplete="new-password"
                                                                    value={channel.apiKey}
                                                                    placeholder={channel.apiFormat === "gemini" ? "填写 Gemini API Key" : "填写当前渠道 API Key"}
                                                                    onChange={(event) => updateChannel(channel.id, { apiKey: event.target.value })}
                                                                    onBlur={(event) => updateChannel(channel.id, { apiKey: event.target.value.trim() })}
                                                                />
                                                            </Form.Item>
                                                            <Form.Item label="Secret Key（可选）" htmlFor={`channel-${channel.id}-secret-key`} className="mb-0 sm:col-span-1" extra="即梦等 AK/SK 协议需要；其他协议留空。">
                                                                <Input.Password
                                                                    id={`channel-${channel.id}-secret-key`}
                                                                    autoComplete="new-password"
                                                                    value={channel.secretKey || ""}
                                                                    placeholder="填写 Secret Key"
                                                                    onChange={(event) => updateChannel(channel.id, { secretKey: event.target.value })}
                                                                    onBlur={(event) => updateChannel(channel.id, { secretKey: event.target.value.trim() })}
                                                                />
                                                            </Form.Item>
                                                        </>
                                                    )}
                                                    <div className="sm:col-span-2">
                                                        <ChannelHeadersEditor value={channel.headers} onChange={(headers) => updateChannel(channel.id, { headers })} />
                                                    </div>
                                                </div>
                                            </section>
                                            <section className="model-editor-section">
                                                <div>
                                                    <h2>模型与能力</h2>
                                                    <p className="mt-1 text-xs text-foreground/50">维护渠道模型，并在单个模型中配置调用协议、能力和定价。</p>
                                                </div>
                                                <Form.Item label="模型列表" htmlFor={`channel-${channel.id}-models`} className="mb-0">
                                                    <Select
                                                        id={`channel-${channel.id}-models`}
                                                        mode="tags"
                                                        showSearch
                                                        allowClear
                                                        maxTagCount="responsive"
                                                        tokenSeparators={[",", "\n"]}
                                                        placeholder="输入模型名，或点击拉取模型"
                                                        value={channel.models}
                                                        onChange={(models) => updateChannel(channel.id, { models: uniqueModels(models) })}
                                                    />
                                                </Form.Item>
                                                <ChannelModelSettings channel={channel} onChange={(modelProfiles) => updateChannel(channel.id, { modelProfiles })} />
                                            </section>
                                        </div>
                                    </ModelEditorModal>
                                )}
                            </section>
                        );
                    })}
                </div>
            ) : (
                <WorkspaceState
                    icon="settings"
                    compact
                    title="连接 SiFlux 服务"
                    action={
                        <Button href="https://siflux.cn" target="_blank" rel="noopener noreferrer">
                            打开 SiFlux 服务
                        </Button>
                    }
                />
            )}
            {serviceEditor !== undefined && <ModelServiceEditor initial={serviceEditor} onClose={() => setServiceEditor(undefined)} onSave={saveService} />}
            <RelayKeysModal open={keysOpen} onClose={() => setKeysOpen(false)} />
        </Form>
    );
}

function WorkflowChannelEntry({ icon, title, description, status, ready, onOpen }: { icon: ReactNode; title: string; description: string; status: string; ready: boolean; onOpen?: () => void }) {
    return (
        <div className="settings-channel flex min-w-0 items-center justify-between gap-3 p-3">
            <div className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 shrink-0 text-[var(--workspace-accent)]" aria-hidden="true">
                    {icon}
                </span>
                <div className="min-w-0">
                    <h4 className="text-sm font-semibold">{title}</h4>
                    <p className="mt-0.5 truncate text-xs text-foreground/55">{description}</p>
                    <span className={`settings-channel-status mt-1.5 ${ready ? "is-ready" : "is-warning"}`}>
                        <i aria-hidden="true" />
                        {status}
                    </span>
                </div>
            </div>
            <Button size="small" onClick={onOpen} disabled={!onOpen}>
                配置
            </Button>
        </div>
    );
}

export function channelValidationError(channel: ModelChannel, connection?: BeefAPIConnectionSummary | null) {
    return channelConnectionError(channel, connection) || validateChannelHeaders(channel.headers) || (!channel.models.length ? "请添加至少一个模型" : "");
}

export function isChannelReady(channel: ModelChannel) {
    return !channelValidationError(channel);
}

export function focusInvalidChannelField(channel: ModelChannel) {
    const baseUrlError = channelConnectionError({ ...channel, apiKey: "valid", secretKey: "valid" });
    const field = baseUrlError ? "base-url" : !channelHasGenerationCredential(channel) ? "api-key" : requiresSecretKey(channel) && !channel.secretKey?.trim() ? "secret-key" : "models";
    requestAnimationFrame(() => {
        const element = document.getElementById(`channel-${channel.id}-${field}`);
        element?.scrollIntoView({ behavior: "smooth", block: "center" });
        element?.focus({ preventScroll: true });
    });
}

function ChannelStatus({ channel, persistence, connection }: { channel: ModelChannel; persistence: ModelConfigPersistenceState; connection?: BeefAPIConnectionSummary | null }) {
    const receipts = useModelConnectionTests((state) => state.receipts);
    const tested = channel.models.map((model) => currentModelConnectionReceipt(receipts, channel, model));
    const passed = tested.filter((result) => result?.success).length;
    const failed = tested.filter((result) => result && !result.success).length;
    const error = channelValidationError(channel, connection);
    const label = modelConfigChannelStatusLabel(channel, persistence, connection);
    const testLabel = failed ? `${failed} 个模型测试失败` : passed ? `${passed}/${channel.models.length} 个模型测试通过` : label;
    return (
        <span className={`settings-channel-status ${error || failed ? "is-warning" : "is-ready"}`}>
            <i aria-hidden="true" />
            {isBuiltinBeefAPIChannel(channel) ? label : error || (persistence.status === "saving" || persistence.status === "error" ? label : testLabel)}
        </span>
    );
}

export function shouldRefreshBeefAPICatalog(previous: string | undefined, next: string) {
    if (next === "connected" && previous !== "connected") return true;
    return next === "disconnected" && Boolean(previous) && previous !== "disconnected";
}

export function mergeManagedBeefAPICatalog(current: AiConfig, server: AiConfig, adoptAuthorizedAssistant = false): AiConfig {
    const serverBeef = server.channels.find((channel) => channel.id === "beefapi");
    let found = false;
    const channels = current.channels.flatMap((channel) => {
        if (channel.id !== "beefapi") return [channel];
        found = true;
        // The hosted BeefAPI channel is retired, so a copy kept in local state
        // must not linger as an empty row next to the pinned relay.
        if (!serverBeef) return [];
        return [{
            ...channel,
            models: [...(serverBeef.models || [])],
            modelProfiles: (serverBeef.modelProfiles || []).map((item) => ({ ...item })),
            apiKey: "",
            secretKey: "",
            credentialRef: serverBeef.credentialRef,
            hasApiKey: serverBeef.hasApiKey,
            hasSecretKey: serverBeef.hasSecretKey,
            baseUrl: serverBeef.baseUrl || channel.baseUrl,
        }];
    });
    if (serverBeef && !found) {
        channels.unshift({
            ...serverBeef,
            apiKey: "",
            secretKey: "",
            models: [...(serverBeef.models || [])],
            modelProfiles: (serverBeef.modelProfiles || []).map((item) => ({ ...item })),
        });
    }
    return withChannels(adoptAuthorizedAssistant ? { ...current, assistantModel: server.assistantModel } : current, channels);
}

export function modelConfigChannelStatusLabel(channel: ModelChannel, persistence: ModelConfigPersistenceState, connection?: BeefAPIConnectionSummary | null) {
    if (isBuiltinBeefAPIChannel(channel)) {
        if (connection?.state === "connected") return "已停用";
        if (connection?.state && connection.state !== "disconnected") return "已停用";
        if (channelHasManagedBeefAPICredential(channel)) return "待确认连接";
        return "未连接";
    }
    if (!channelHasGenerationCredential(channel)) return "待配置";
    if (persistence.status === "saving") return "保存中";
    if (persistence.status === "error") return "保存失败";
    if (persistence.status === "saved") return "已保存 · 尚未测试";
    return "尚未测试";
}

export function modelConfigChannelPresentation(channel: ModelChannel) {
    const builtin = isBuiltinBeefAPIChannel(channel);
    return {
        builtin,
        deletable: !builtin,
        adapterLabel: builtin ? "应用内置适配" : "",
    };
}

function uniqueModels(models: string[]) {
    return Array.from(new Set(models.map((model) => model.trim()).filter(Boolean)));
}

function channelConnectionMode(channel: ModelChannel): UserChannelConnection {
    return channel.apiFormat === "gemini" ? "gemini" : "openai";
}

function channelProtocolLabel(channel: ModelChannel) {
    return channelConnectionMode(channel) === "gemini" ? "Gemini 原生" : "OpenAI 兼容";
}

function isKnownDefaultBaseUrl(value: string) {
    const normalized = value.trim().replace(/\/+$/, "");
    if (!normalized) return true;
    return [defaultBaseUrlForApiFormat("openai"), defaultBaseUrlForApiFormat("gemini")].some((candidate) => candidate.replace(/\/+$/, "") === normalized);
}
