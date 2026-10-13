"use client";

import ErrorPage, { type ErrorPageProps } from "./error";
import { frameCopy } from "@/lib/copy";
import { fontVariables } from "./fonts";
import "./globals.css";

// Replaces the root layout when it fails, so it brings its own document, fonts, and styles.
export default function GlobalError(props: ErrorPageProps) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="font-sans">
        <title>{frameCopy.failed.documentTitle}</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
