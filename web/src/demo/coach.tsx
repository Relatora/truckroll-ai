"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Place = "above" | "below" | "left" | "right";

export type Hint = {
  id: string;
  /** Looked up again and again: pages load, forms change, and the bubble has to keep up. */
  target: () => HTMLElement | null;
  text: string;
  touchText?: string;
  /** Where to sit, best first. The first with room wins. */
  places: Place[];
  /** Bring the target into view once, for screens where it starts below the fold. */
  scroll?: boolean;
  /** A worded button instead of the cross, for a tip whose closing finishes the step. */
  confirm?: string;
  onClose?: () => void;
};

const GAP = 14;
const EDGE = 12;
/** The app's search bar stays at the top of the screen. */
const HEADER = 76;

/**
 * A bubble that points at the first hint whose target is on the page. It follows the target, steps
 * aside for menus and dialogs, and waits at the edge of the screen when the target is scrolled away.
 */
export function Coach({ hints, onClose }: { hints: Hint[]; onClose: (hint: Hint) => void }) {
  const bubble = useRef<HTMLDivElement>(null);
  const arrow = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const scrolled = useRef(new Set<string>());
  const latest = useRef(hints);
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    latest.current = hints;
  });

  useEffect(() => {
    let frame = 0;
    let settledAt = 0;
    let last = "";
    let current: string | null = null;

    const follow = () => {
      frame = requestAnimationFrame(follow);
      const covered = document.querySelector('[role="menu"], [role="dialog"], [role="listbox"]');
      let target: HTMLElement | null = null;
      const hint = covered ? undefined : latest.current.find((h) => (target = h.target()));
      const id = hint?.id ?? null;
      if (id !== current) {
        current = id;
        settledAt = 0;
        last = "";
        setShown(id);
      }

      const box = bubble.current;
      if (!hint || !target || !box || !arrow.current || !ring.current) return;
      const rect = (target as HTMLElement).getBoundingClientRect();

      // Wait for entrance animations to stop before pointing, so it never chases a moving card.
      const where = [rect.left, rect.top, rect.width].map(Math.round).join();
      if (where !== last) {
        last = where;
        if (box.style.opacity !== "1") settledAt = performance.now() + 220;
      }
      const waiting = performance.now() < settledAt || rect.width === 0;

      if (!waiting && hint.scroll && !scrolled.current.has(hint.id)) {
        scrolled.current.add(hint.id);
        if (rect.top < HEADER || rect.bottom + box.offsetHeight + GAP > innerHeight) {
          (target as HTMLElement).scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        }
      }

      place(box, arrow.current, ring.current, rect, hint.places);
      box.style.opacity = waiting ? "0" : "1";
      box.style.visibility = waiting ? "hidden" : "visible";
      if (waiting) ring.current.style.opacity = "0";
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, []);

  const hint = hints.find((h) => h.id === shown);
  return (
    <div role="status">
      {hint && (
        <>
          <span ref={ring} aria-hidden className="pointer-events-none fixed top-0 left-0 z-[44] rounded-xl opacity-0 ring-3 ring-[#2f6fe4] motion-safe:animate-pulse" />
          <div
            key={hint.id}
            ref={bubble}
            data-tour-bubble={hint.id}
            style={{ opacity: 0, visibility: "hidden" }}
            className="fixed top-0 left-0 z-[45] flex w-max max-w-[min(15.5rem,calc(100vw-1.5rem))] items-start gap-1 rounded-2xl bg-[#1d57c4] py-2.5 pr-1.5 pl-3.5 text-sm font-medium text-white shadow-lift transition-opacity duration-200"
          >
            <p className="py-0.5 leading-snug">
              <span className="pointer-coarse:hidden">{hint.text}</span>
              <span className="hidden pointer-coarse:inline">{hint.touchText ?? hint.text}</span>
            </p>
            {hint.confirm ? (
              <button type="button" onClick={() => onClose(hint)} className="mr-1 shrink-0 self-end rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-[#1d57c4] outline-none hover:bg-white/90 focus-visible:ring-3 focus-visible:ring-white/60">
                {hint.confirm}
              </button>
            ) : (
              <button type="button" onClick={() => onClose(hint)} aria-label="Hide this tip" className="shrink-0 rounded-full p-1.5 text-white/80 outline-none hover:bg-white/15 hover:text-white focus-visible:ring-3 focus-visible:ring-white/60">
                <X className="size-3.5" />
              </button>
            )}
            <span ref={arrow} aria-hidden className="absolute top-0 left-0 size-3 rounded-[3px] bg-[#1d57c4]" />
          </div>
        </>
      )}
    </div>
  );
}

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

function place(box: HTMLElement, arrow: HTMLElement, ring: HTMLElement, target: DOMRect, places: Place[]) {
  const [width, height] = [box.offsetWidth, box.offsetHeight];
  const [screenWidth, screenHeight] = [document.documentElement.clientWidth, window.innerHeight];
  // The dock runs along the bottom of a phone.
  const bottomEdge = screenWidth < 768 ? 88 : EDGE;
  const middle = { x: target.left + target.width / 2, y: target.top + target.height / 2 };

  const away = middle.y < 0 ? "up" : middle.y > screenHeight - bottomEdge ? "down" : null;
  const room: Record<Place, boolean> = {
    above: target.top - GAP - height >= EDGE,
    below: target.bottom + GAP + height <= screenHeight - bottomEdge,
    left: target.left - GAP - width >= EDGE,
    right: target.right + GAP + width <= screenWidth - EDGE,
  };
  const side = places.find((p) => room[p]) ?? places.at(-1)!;

  let x = between(middle.x - width / 2, EDGE, screenWidth - width - EDGE);
  let y = between(middle.y - height / 2, EDGE, screenHeight - height - bottomEdge);
  if (away === "up") y = EDGE;
  else if (away === "down") y = screenHeight - height - bottomEdge - GAP;
  else if (side === "above") y = target.top - GAP - height;
  else if (side === "below") y = target.bottom + GAP;
  else if (side === "left") x = target.left - GAP - width;
  else x = target.right + GAP;

  box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;

  // The arrow sits on the edge facing the target, as near its middle as the bubble reaches.
  const facing = away === "up" ? "below" : away === "down" ? "above" : side;
  const along = { x: between(middle.x - x, 20, width - 20) - 6, y: between(middle.y - y, 18, height - 18) - 6 };
  const [arrowX, arrowY] = facing === "above" ? [along.x, height - 7] : facing === "below" ? [along.x, -5] : facing === "left" ? [width - 7, along.y] : [-5, along.y];
  arrow.style.transform = `translate(${Math.round(arrowX)}px, ${Math.round(arrowY)}px) rotate(45deg)`;

  ring.style.opacity = away ? "0" : "1";
  ring.style.transform = `translate(${Math.round(target.left - 3)}px, ${Math.round(target.top - 3)}px)`;
  ring.style.width = `${Math.round(target.width + 6)}px`;
  ring.style.height = `${Math.round(target.height + 6)}px`;
}
