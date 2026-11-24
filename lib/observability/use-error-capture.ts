"use client";
import { useEffect } from "react";
import { captureError } from "./capture";

export function useErrorCapture(error: unknown) {
  useEffect(() => {
    void captureError(error, { boundary: true, route: window.location.pathname });
  }, [error]);
}
