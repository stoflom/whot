// Copyright 2026 C Lombard
// SPDX-License-Identifier: Apache-2.0

import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  // scratch/ is the documented local scratch area (never committed —
  // AGENTS.md/gitignore); its debug leftovers must not fail local lint
  // the way CI (a clean checkout) never sees them.
  { ignores: ["dist/", "node_modules/", "src-tauri/target/", "src-tauri/gen/", "scratch/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { "react-hooks": reactHooks },
    rules: {
      // F13: would have caught the F4 conditional-hook crashes
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // browser-emulating harness scripts (test/gui-mock) run in-page
    files: ["test/gui-mock/**/*.js"],
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        console: "readonly",
        fetch: "readonly",
        alert: "readonly",
        URL: "readonly",
        // #212: the binary image stand-in decodes its JPEG constant
        atob: "readonly",
        // #167: the in-page import runner schedules its scripted child
        // over timers (mock.js's window-sandbox emulation)
        setTimeout: "readonly",
        clearTimeout: "readonly",
        // #185: mock.js reads its ?no_db=1 init param from the URL
        location: "readonly",
        URLSearchParams: "readonly",
      },
    },
  },
);
