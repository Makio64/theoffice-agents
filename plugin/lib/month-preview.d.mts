import type { OfficeMonthPreview } from '../types/index.js'

/** Month's calendar and running counts, before the collector finishes its first read. */
export declare function renderMonthPreview(preview: OfficeMonthPreview, options: { width: number; night: boolean }): string
