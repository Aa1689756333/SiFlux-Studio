import type { CanvasNodeMetadata } from "@/types/canvas";

/** 同一节点内的生成结果栈：用于叠卡回看与生成信息展示。 */
export type CanvasNodeGenerationEntry = {
    storageKey?: string;
    content?: string;
    assetId?: string;
    prompt?: string;
    model?: string;
    size?: string;
    quality?: string;
    createdAtMs: number;
    taskId?: string;
};

export const NODE_GENERATION_LIMIT = 12;

function entryKey(entry: Pick<CanvasNodeGenerationEntry, "storageKey" | "taskId" | "content">) {
    return entry.storageKey || entry.taskId || entry.content || "";
}

/** 追加一次新结果并把当前项指向它。 */
export function appendNodeGenerationEntry(metadata: CanvasNodeMetadata | undefined, entry: CanvasNodeGenerationEntry) {
    const existing = Array.isArray(metadata?.generationHistory) ? metadata.generationHistory : [];
    const key = entryKey(entry);
    const deduped = key ? existing.filter((item) => entryKey(item) !== key) : existing;
    const next = [...deduped, entry];
    const trimmed = next.length > NODE_GENERATION_LIMIT ? next.slice(next.length - NODE_GENERATION_LIMIT) : next;
    return { generationHistory: trimmed, generationHistoryIndex: trimmed.length - 1 };
}

/** 当前展示的历史项；没有历史时返回 undefined。 */
export function activeNodeGenerationEntry(metadata: CanvasNodeMetadata | undefined): CanvasNodeGenerationEntry | undefined {
    const history = metadata?.generationHistory;
    if (!Array.isArray(history) || !history.length) return undefined;
    const index = typeof metadata?.generationHistoryIndex === "number" ? metadata.generationHistoryIndex : history.length - 1;
    return history[Math.min(Math.max(index, 0), history.length - 1)];
}

/** 切换历史项，返回需要写回节点的 metadata 片段；到头则返回 null。 */
export function switchNodeGenerationEntry(metadata: CanvasNodeMetadata | undefined, delta: number) {
    const history = metadata?.generationHistory;
    if (!Array.isArray(history) || history.length < 2) return null;
    const current = typeof metadata?.generationHistoryIndex === "number" ? metadata.generationHistoryIndex : history.length - 1;
    const next = Math.min(Math.max(current + delta, 0), history.length - 1);
    if (next === current) return null;
    const entry = history[next];
    return {
        generationHistoryIndex: next,
        content: entry.content,
        storageKey: entry.storageKey,
        assetId: entry.assetId,
    };
}