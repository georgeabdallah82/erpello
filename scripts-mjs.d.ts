// Types for the plain-JavaScript checks that the tests import.
declare module '*/scripts/backend-audit.mjs' { export function auditRoute(path: string, text: string): string[]; export function auditFile(path: string, text: string): string[] }
declare module '*/scripts/brand-check.mjs' { export function findBrand(path: string, text: string): string[] }
