"use client";

import { useLayoutEffect, useRef } from "react";

// Presentation only: no scroll interception, data changes or animation library.
export function useMotion(enabled: boolean, view: string) {
  const rootRef = useRef<HTMLDivElement>(null);
  const introduced = useRef(false);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer: IntersectionObserver | null = null;
    let targets: HTMLElement[] = [];

    const clear = () => {
      observer?.disconnect();
      observer = null;
      targets.forEach(el => { el.removeAttribute("data-reveal"); el.style.removeProperty("--reveal-delay"); });
      targets = [];
      root.removeAttribute("data-motion");
      root.removeAttribute("data-motion-intro");
    };
    const reveal = (el: HTMLElement, instant = false) => {
      el.dataset.reveal = instant ? "instant" : "visible";
      observer?.unobserve(el);
    };
    const setup = () => {
      clear();
      if (preference.matches || typeof IntersectionObserver === "undefined") return;
      root.dataset.motion = "ready";
      if (!introduced.current) { root.dataset.motionIntro = "true"; introduced.current = true; }
      targets = Array.from(root.querySelectorAll<HTMLElement>(".section-heading, .editorial-note, .round-card, .report-item, .history-row"));
      observer = new IntersectionObserver(entries => {
        entries.forEach(entry => { if (entry.isIntersecting) reveal(entry.target as HTMLElement); });
      }, { threshold: 0, rootMargin: "0px 0px -16px 0px" });
      targets.forEach((el, i) => {
        el.style.setProperty("--reveal-delay", `${Math.min(i % 3, 2) * 35}ms`);
        el.dataset.reveal = "pending";
        observer!.observe(el);
      });
    };
    const focus = (event: FocusEvent) => {
      if (event.target instanceof Element) {
        const el = event.target.closest<HTMLElement>("[data-reveal]");
        if (el) reveal(el, true);
      }
    };
    setup();
    root.addEventListener("focusin", focus);
    preference.addEventListener("change", setup);
    return () => { clear(); root.removeEventListener("focusin", focus); preference.removeEventListener("change", setup); };
  }, [enabled, view]);

  return rootRef;
}
