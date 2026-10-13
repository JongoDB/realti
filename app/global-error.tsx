"use client";

import ErrorPage, { type ErrorPageProps } from "./error";
import { fontVariables } from "./fonts";
import "./globals.css";

// Replaces the root layout when it fails, so it brings its own document, fonts, and styles.
export default function GlobalError(props: ErrorPageProps) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="font-sans">
        <title>This page didn&apos;t load · Realti</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}
