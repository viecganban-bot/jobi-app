export interface PhotoClass { brand_id?: number; env: string | null; product: string | null; evidence: string | null; v: number }
export const PHOTO_CLASS_VERSION: number
export const PHOTO_ENVS: string[]
export const PHOTO_PRODUCTS: string[]
export const PHOTO_CLASS_PROMPT: string
export function checkPhotoClass(raw: unknown, source: string): PhotoClass
export function readPhotoClass(v: unknown): PhotoClass | null
export function storedPhotoClass(value: unknown, brandId?: number): Omit<PhotoClass, "evidence"> | null
export const isFactoryEnv: (env: string) => boolean
