import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["{lib,app,components}/**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/mobile", "**/mobile/**", "@/mobile", "@/mobile/**", "mobile", "mobile/**"],
          message: "Web/server code must not depend on the mobile install; import shared lib/native modules instead.",
        }],
      }],
      "no-restricted-syntax": ["error", {
        selector: "ImportExpression[source.value=/^(.*\\/)?mobile(\\/|$)/], ImportExpression > TemplateLiteral[expressions.length=0] > TemplateElement[value.raw=/^(.*\\/)?mobile(\\/|$)/]",
        message: "Web/server code must not depend on the mobile install; import shared lib/native modules instead.",
      }],
    },
  },
  globalIgnores(["mobile/**", ".next/**", "out/**", "build/**", "next-env.d.ts", "coverage/**", "playwright-report/**", "test-results/**"]),
]);

export default eslintConfig;
