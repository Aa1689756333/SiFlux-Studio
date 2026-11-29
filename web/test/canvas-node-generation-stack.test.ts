import { expect, test } from "bun:test";

import { activeNodeGenerationEntry, appendNodeGenerationEntry, NODE_GENERATION_LIMIT, switchNodeGenerationEntry } from "../src/lib/canvas/canvas-node-generation-stack";
import type { CanvasNodeMetadata } from "../src/types/canvas";

function entry(storageKey: string, extra: Partial<Record<string, unknown>> = {}) {
    return { storageKey, content: `url-${storageKey}`, createdAtMs: 1, ...extra } as never;
}

test("首次生成写入历史并指向它", () => {
    const patch = appendNodeGenerationEntry(undefined, entry("a.png"));
    expect(patch.generationHistory).toHaveLength(1);
    expect(patch.generationHistoryIndex).toBe(0);
});

test("新结果追加到末尾并成为当前项", () => {
    const first = appendNodeGenerationEntry(undefined, entry("a.png"));
    const metadata = { ...first } as CanvasNodeMetadata;
    const second = appendNodeGenerationEntry(metadata, entry("b.png"));
    expect(second.generationHistory.map((item) => item.storageKey)).toEqual(["a.png", "b.png"]);
    expect(second.generationHistoryIndex).toBe(1);
    expect(activeNodeGenerationEntry({ ...metadata, ...second } as CanvasNodeMetadata)?.storageKey).toBe("b.png");
});

test("同一结果重复写入不会堆叠", () => {
    const first = appendNodeGenerationEntry(undefined, entry("a.png"));
    const second = appendNodeGenerationEntry({ ...first } as CanvasNodeMetadata, entry("a.png"));
    expect(second.generationHistory).toHaveLength(1);
});

test("历史超过上限时丢掉最旧的", () => {
    let metadata: CanvasNodeMetadata | undefined;
    for (let index = 0; index < NODE_GENERATION_LIMIT + 3; index += 1) {
        metadata = { ...(metadata || {}), ...appendNodeGenerationEntry(metadata, entry(`img-${index}.png`)) } as CanvasNodeMetadata;
    }
    expect(metadata?.generationHistory).toHaveLength(NODE_GENERATION_LIMIT);
    expect(metadata?.generationHistory?.[0]?.storageKey).toBe("img-3.png");
});

test("切换历史返回对应的图片与下标", () => {
    let metadata: CanvasNodeMetadata = { ...appendNodeGenerationEntry(undefined, entry("a.png")) } as CanvasNodeMetadata;
    metadata = { ...metadata, ...appendNodeGenerationEntry(metadata, entry("b.png")) } as CanvasNodeMetadata;
    const patch = switchNodeGenerationEntry(metadata, -1);
    expect(patch?.generationHistoryIndex).toBe(0);
    expect(patch?.storageKey).toBe("a.png");
    expect(patch?.content).toBe("url-a.png");
    expect(switchNodeGenerationEntry({ ...metadata, ...patch } as CanvasNodeMetadata, -1)).toBeNull();
});

test("只有一条历史时不响应切换", () => {
    const metadata = { ...appendNodeGenerationEntry(undefined, entry("a.png")) } as CanvasNodeMetadata;
    expect(switchNodeGenerationEntry(metadata, 1)).toBeNull();
});