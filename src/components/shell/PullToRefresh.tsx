"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import clsx from "clsx";
import { PULL_MAX, PULL_TRIGGER, resistPull } from "./pull";

/** Gestures on these (piano keys, sliders, text fields) belong to the control, not to the page. */
function ownsGesture(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.matches("input, textarea, select, [contenteditable]")) return true;
    if (getComputedStyle(el).touchAction === "none") return true;
  }
  return false;
}

/** Touch pull-down at the top of the page reloads it (also inside an installed PWA, which has no browser UI). */
export function PullToRefresh() {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const start = useRef<number | null>(null);
  const current = useRef(0);

  useEffect(() => {
    const set = (v: number) => {
      current.current = v;
      setPull(v);
    };
    const onStart = (e: TouchEvent) => {
      start.current = e.touches.length === 1 && window.scrollY <= 0 && !ownsGesture(e.target) ? e.touches[0].clientY : null;
    };
    const onMove = (e: TouchEvent) => {
      if (start.current === null) return;
      const p = resistPull(e.touches[0].clientY - start.current);
      if (p === 0 || window.scrollY > 0) {
        start.current = null;
        set(0);
        return;
      }
      if (e.cancelable) e.preventDefault(); // replaces the browser's own pull/bounce so only one refresh UI shows
      set(p);
    };
    const onEnd = () => {
      if (start.current === null) return;
      start.current = null;
      if (current.current >= PULL_TRIGGER) {
        setRefreshing(true);
        set(PULL_TRIGGER);
        window.location.reload();
      } else set(0);
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  if (pull === 0) return null;
  const ready = pull >= PULL_TRIGGER;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 z-50 flex justify-center"
      style={{ top: `calc(env(safe-area-inset-top) + ${pull - 44}px)`, opacity: Math.min(1, pull / PULL_TRIGGER) }}
    >
      <div className={clsx("flex size-10 items-center justify-center rounded-full border border-border bg-surface shadow-lg", ready ? "text-primary" : "text-muted")}>
        <RefreshCw
          className={clsx("size-5", refreshing && "animate-spin")}
          style={refreshing ? undefined : { transform: `rotate(${(pull / PULL_MAX) * 360}deg)` }}
        />
      </div>
    </div>
  );
}
