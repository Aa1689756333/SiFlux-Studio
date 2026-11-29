import { useEffect, useMemo, useState } from "react";
import { Modal } from "antd";
import { ChevronLeft, ChevronRight, Columns2, Check, X } from "lucide-react";

import { resolveResourceUrl } from "@/services/api/resources";
import type { CanvasNodeData } from "@/types/canvas";

type HistoryEntry = NonNullable<NonNullable<CanvasNodeData["metadata"]>["generationHistory"]>[number];

export type CanvasGenerationWorkbenchProps = {
    node: CanvasNodeData;
    open: boolean;
    onClose: () => void;
    onUse: (index: number) => void;
};

function entryUrl(entry: HistoryEntry) {
    return resolveResourceUrl(entry?.storageKey, entry?.content || "");
}

function formatTime(value?: number) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 图片节点的生成历史工作台：看全部结果、并排对比、选用其中一张。 */
export function CanvasGenerationWorkbench({ node, open, onClose, onUse }: CanvasGenerationWorkbenchProps) {
    const history = useMemo(() => (Array.isArray(node.metadata?.generationHistory) ? node.metadata.generationHistory : []), [node.metadata?.generationHistory]);
    const currentIndex = typeof node.metadata?.generationHistoryIndex === "number" ? node.metadata.generationHistoryIndex : history.length - 1;
    const [selected, setSelected] = useState(currentIndex);
    const [compareWith, setCompareWith] = useState<number | null>(null);

    useEffect(() => {
        if (!open) return;
        setSelected(currentIndex);
        setCompareWith(null);
    }, [open, currentIndex]);

    const selectedEntry = history[selected];
    const compareEntry = compareWith != null ? history[compareWith] : undefined;
    const canStep = history.length > 1;

    const step = (delta: number) => {
        setSelected((value) => Math.min(Math.max(value + delta, 0), history.length - 1));
    };

    return (
        <Modal open={open} onCancel={onClose} footer={null} width={980} title="生成历史" destroyOnClose>
            {history.length === 0 ? (
                <p className="m-0 py-10 text-center text-sm text-foreground/55">这个节点还没有生成结果。</p>
            ) : (
                <div className="space-y-3">
                    <div className={compareEntry ? "grid grid-cols-2 gap-3" : "grid grid-cols-1 gap-3"}>
                        <section className="space-y-2">
                            <div className="relative flex min-h-[320px] items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-foreground/[.02]">
                                {entryUrl(selectedEntry) ? (
                                    <img src={entryUrl(selectedEntry)} alt="" className="max-h-[420px] w-full object-contain" />
                                ) : (
                                    <span className="text-xs text-foreground/45">图片不可用</span>
                                )}
                                {canStep ? (
                                    <>
                                        <button type="button" aria-label="上一张" disabled={selected <= 0} onClick={() => step(-1)} className="absolute left-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-background/80 disabled:opacity-35">
                                            <ChevronLeft className="size-4" />
                                        </button>
                                        <button type="button" aria-label="下一张" disabled={selected >= history.length - 1} onClick={() => step(1)} className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full bg-background/80 disabled:opacity-35">
                                            <ChevronRight className="size-4" />
                                        </button>
                                    </>
                                ) : null}
                            </div>
                            <HistoryMeta entry={selectedEntry} index={selected} total={history.length} />
                        </section>
                        {compareEntry ? (
                            <section className="space-y-2">
                                <div className="flex min-h-[320px] items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-foreground/[.02]">
                                    {entryUrl(compareEntry) ? (
                                        <img src={entryUrl(compareEntry)} alt="" className="max-h-[420px] w-full object-contain" />
                                    ) : (
                                        <span className="text-xs text-foreground/45">图片不可用</span>
                                    )}
                                </div>
                                <HistoryMeta entry={compareEntry} index={compareWith ?? 0} total={history.length} />
                            </section>
                        ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 text-xs"
                            onClick={() => onUse(selected)}
                        >
                            <Check className="size-3.5" />
                            {selected === currentIndex ? "当前使用中" : "使用这张"}
                        </button>
                        <button
                            type="button"
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 text-xs"
                            disabled={history.length < 2}
                            onClick={() => setCompareWith(compareWith == null ? (selected === 0 ? 1 : 0) : null)}
                        >
                            <Columns2 className="size-3.5" />
                            {compareWith == null ? "并排对比" : "取消对比"}
                        </button>
                        {compareWith != null ? (
                            <span className="text-xs text-foreground/50">点缩略图选择对比对象</span>
                        ) : null}
                        <button type="button" className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/60 px-3 text-xs" onClick={onClose}>
                            <X className="size-3.5" />
                            关闭
                        </button>
                    </div>

                    <div className="grid max-h-[200px] grid-cols-6 gap-2 overflow-y-auto rounded-xl border border-border/60 p-2">
                        {history.map((entry, index) => {
                            const url = entryUrl(entry);
                            const isSelected = index === selected;
                            const isComparing = index === compareWith;
                            return (
                                <button
                                    key={entry.storageKey || entry.taskId || index}
                                    type="button"
                                    aria-label={`第 ${index + 1} 张`}
                                    onClick={() => {
                                        if (compareWith != null && index !== selected) setCompareWith(index);
                                        else setSelected(index);
                                    }}
                                    className={`relative aspect-square overflow-hidden rounded-lg border ${isSelected ? "border-primary" : isComparing ? "border-dashed border-primary/60" : "border-border/50"}`}
                                >
                                    {url ? <img src={url} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-[10px] text-foreground/40">无图</span>}
                                    <span className="absolute bottom-0 left-0 rounded-tr bg-background/80 px-1 text-[10px] tabular-nums">{index + 1}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </Modal>
    );
}

function HistoryMeta({ entry, index, total }: { entry: HistoryEntry; index: number; total: number }) {
    if (!entry) return null;
    const params = [entry.model, entry.size, entry.quality].filter(Boolean).join(" · ");
    return (
        <div className="space-y-1 text-[11px] leading-4 text-foreground/55">
            <div className="flex items-center gap-2">
                <span className="tabular-nums text-foreground/70">{index + 1}/{total}</span>
                {params ? <span className="truncate">{params}</span> : null}
                <span className="ml-auto shrink-0">{formatTime(entry.createdAtMs)}</span>
            </div>
            {entry.prompt ? <p className="m-0 line-clamp-2 text-foreground/45">{entry.prompt}</p> : null}
        </div>
    );
}