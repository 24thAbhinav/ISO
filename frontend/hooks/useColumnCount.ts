"use client";

import { useEffect, useState } from "react";

type BreakpointColumns = Record<string | number, number>;

const getColumnCount = (breakpointCols: BreakpointColumns): number => {
  if (typeof window === "undefined") return breakpointCols.default ?? 1;

  const width = window.innerWidth;
  const breakpoints = Object.entries(breakpointCols)
    .filter(([key]) => key !== "default")
    .map(([key, columns]) => [Number(key), columns] as const)
    .sort((a, b) => a[0] - b[0]);

  for (const [maxWidth, columns] of breakpoints) {
    if (width <= maxWidth) return columns;
  }
  return breakpointCols.default ?? 1;
};

export const useColumnCount = (breakpointCols: BreakpointColumns): number => {
  const [columns, setColumns] = useState(() => getColumnCount(breakpointCols));

  useEffect(() => {
    const onResize = () => setColumns(getColumnCount(breakpointCols));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpointCols]);

  return columns;
};

export const getWaveDelay = (index: number, columns: number, step = 60, cycle = 12): number =>
  ((Math.floor(index / columns) + (index % columns)) % cycle) * step;
