// 注釈ごとのコメント（FR-TEAM-02, ADR-0019）。コメントの入力欄・一覧・ピンはアーティファクトのホストが出し、
// Harie は「どの画像のどの注釈か」の名前と、画面上の位置だけを受け持つ
import { hitTest } from "@harie/editor";
import type { HarieDocument } from "@harie/model";
import { annotationBounds } from "@harie/render";
import { useEffect, useRef } from "react";
import { type HostAnchors, type HostPoint, type HostThread, useHostCapability } from "./host";

/** コメントの場所。注釈の上なら注釈に付いて動き、何もない所は画像の中の比率で持つ */
type Spot = { annotation: string } | { x: number; y: number };

export function anchorName(guide: string, spot: Spot): string {
  return "annotation" in spot
    ? `${guide}/annotation/${spot.annotation}`
    : `${guide}/point/${spot.x.toFixed(4)},${spot.y.toFixed(4)}`;
}

export function parseAnchor(anchor: string): { guide: string; spot: Spot } | null {
  const [guide, kind, ...rest] = anchor.split("/");
  const value = rest.join("/");
  if (guide === undefined || guide === "" || value === "") return null;
  if (kind === "annotation") return { guide, spot: { annotation: value } };
  if (kind !== "point") return null;
  const [x, y] = value.split(",").map(Number);
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { guide, spot: { x, y } };
}

/** 画像の座標で見たコメントの位置。注釈が消えていれば null（ホストの一覧にだけ残る） */
export function spotPoint(doc: HarieDocument, spot: Spot): HostPoint | null {
  if (!("annotation" in spot)) {
    return { x: spot.x * doc.canvas.width, y: spot.y * doc.canvas.height };
  }
  const annotation = doc.annotations.find((a) => a.id === spot.annotation);
  if (annotation === undefined) return null;
  const b = annotationBounds(annotation);
  return { x: b.x + b.w, y: b.y };
}

const overlay = () => document.querySelector<SVGSVGElement>(".harie-canvas-overlay");

/**
 * 開いている画像（みんなの画像に置いたもの）の注釈にコメントを付けられるようにする。
 * 置いていない画像はほかの人から見えないので、ホストの既定のコメントのままにする
 */
export function useGuideComments(
  doc: HarieDocument,
  guide: string | null,
  onRevealGuide: (guide: string) => void,
): void {
  const comments = useHostCapability("comments");
  const latest = useRef({ doc, onRevealGuide });
  latest.current = { doc, onRevealGuide };
  const place = useRef<() => void>(() => {});

  useEffect(() => {
    if (comments === null || guide === null) return;
    let anchors: HostAnchors | null = null;
    let ended = false;
    let commenting = false;
    let threads: HostThread[] = [];

    const update = () => {
      const ctm = overlay()?.getScreenCTM();
      if (anchors === null || ctm == null) return;
      const map: Record<string, HostPoint> = {};
      for (const t of threads) {
        const at = parseAnchor(t.anchor);
        const p = at?.guide === guide ? spotPoint(latest.current.doc, at.spot) : null;
        if (p === null) continue;
        const s = new DOMPoint(p.x, p.y).matrixTransform(ctm);
        map[t.id] = { x: s.x + window.scrollX, y: s.y + window.scrollY };
      }
      anchors.placed(map);
    };
    place.current = update;

    // コメントモードの間のクリックは、注釈の選択や描画に渡さずコメントにする
    const onPointerDown = (e: PointerEvent) => {
      const svg = overlay();
      const ctm = svg?.getScreenCTM();
      if (!commenting || anchors === null || svg == null || ctm == null) return;
      if (!(e.target instanceof Node) || !svg.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      const { canvas } = latest.current.doc;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      const hit = hitTest(latest.current.doc, p, 8 / ctm.a);
      const spot = hit ? { annotation: hit.id } : { x: p.x / canvas.width, y: p.y / canvas.height };
      anchors.compose(anchorName(guide, spot), { x: e.pageX, y: e.pageY }).catch(() => {});
    };

    void comments
      .customAnchors({
        mode: (on) => {
          commenting = on;
          if (!on) threads = [];
        },
        threads: (list) => {
          threads = list;
          update();
        },
        reveal: (id) => {
          const at = parseAnchor(threads.find((t) => t.id === id)?.anchor ?? "");
          if (at === null) return;
          if (at.guide === guide) overlay()?.scrollIntoView({ block: "nearest" });
          else latest.current.onRevealGuide(at.guide);
        },
      })
      .then((a) => {
        if (ended) a.release();
        else {
          anchors = a;
          update();
        }
      })
      .catch(() => {
        // 登録できない環境では、ホストの既定のコメントのまま使う
      });

    window.addEventListener("pointerdown", onPointerDown, true);
    // 画像の置き場（.harie-stage）の中のスクロールでもピンがずれるので置き直す
    window.addEventListener("scroll", update, true);
    const resized = new ResizeObserver(update);
    const svg = overlay();
    if (svg !== null) resized.observe(svg);
    return () => {
      ended = true;
      place.current = () => {};
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", update, true);
      resized.disconnect();
      anchors?.release();
    };
  }, [comments, guide]);

  // 注釈を動かしたらピンも付いていく
  // biome-ignore lint/correctness/useExhaustiveDependencies: doc が変わったときに置き直す
  useEffect(() => place.current(), [doc]);
}
