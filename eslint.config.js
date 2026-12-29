import ts from "typescript-eslint";
import js from "@eslint/js";
export default ts.config({ignores:["**/dist/**","tests/performance/**"]},js.configs.recommended,...ts.configs.recommended,{rules:{"@typescript-eslint/no-unused-vars":["error",{argsIgnorePattern:"^_"}]}})
