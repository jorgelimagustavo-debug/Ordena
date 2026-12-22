// Tipos de scripts/migrations.mjs (usado pelo teste src/lib/migrations.test.ts).
export interface Migration { file: string; version: string; number: number; name: string }
export interface Reservation { number: number; version: string; branch: string; name: string }
export const RESERVED: Reservation[]
export function parseMigration(file: string): Migration | null
export function nextVersion(version: string): string
export function checkMigrations(files: string[], reserved?: Reservation[]): string[]
export function nextMigration(files: string[], slug: string, reserved?: Reservation[]): string
