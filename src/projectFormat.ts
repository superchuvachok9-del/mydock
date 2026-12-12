export const CURRENT_PROJECT_VERSION = 3

export type ProjectShape = 'box' | 'sphere' | 'cylinder' | 'model'
export type ProjectRoomShape = 'rectangle' | 'square' | 'narrow' | 'l-shape'

export type ProjectPart = {
  id: number
  name: string
  type: ProjectShape
  size: [number, number, number]
  position: [number, number, number]
  rotation: [number, number, number]
  color: string
  modelUrl?: string
  fileName?: string
  [key: string]: unknown
}

export type ProjectRoom = {
  shape: ProjectRoomShape
  width: number
  depth: number
  height: number
  [key: string]: unknown
}

export type ProjectPhoto = {
  id: string
  name: string
  dataUrl: string
  addedAt: string
}

export type ProjectFile = {
  version: number
  app: 'ROOMCRAFT'
  projectName: string
  parts: ProjectPart[]
  room: ProjectRoom
  photos: ProjectPhoto[]
  [key: string]: unknown
}

type ProjectInput = {
  projectName: string
  parts: ProjectPart[]
  room: ProjectRoom
  photos: ProjectPhoto[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const tuple3 = (value: unknown, fallback: [number, number, number], label: string): [number, number, number] => {
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.length !== 3 || !value.every(isFiniteNumber)) {
    throw new Error(`Invalid ${label}: expected three finite numbers.`)
  }
  return [value[0], value[1], value[2]]
}

const migrateV1ToV2 = (source: Record<string, unknown>): Record<string, unknown> => ({
  ...source,
  version: 2,
  app: 'ROOMCRAFT',
  projectName: typeof source.projectName === 'string' ? source.projectName : 'Untitled project',
  parts: source.parts,
  room: source.room,
})

const migrateV2ToV3 = (source: Record<string, unknown>): Record<string, unknown> => ({
  ...source,
  version: 3,
  photos: Array.isArray(source.photos) ? source.photos : [],
})

const migrations: Record<number, (source: Record<string, unknown>) => Record<string, unknown>> = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
}

export function createProjectFile(input: ProjectInput): ProjectFile {
  return {
    version: CURRENT_PROJECT_VERSION,
    app: 'ROOMCRAFT',
    projectName: input.projectName || 'Untitled project',
    parts: input.parts,
    room: input.room,
    photos: input.photos,
  }
}

export function parseProjectFile(text: string): ProjectInput & { migrated: boolean } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('The file is not valid JSON.')
  }
  if (!isRecord(parsed)) throw new Error('The file must contain a ROOMCRAFT project object.')

  const detectedVersion: unknown = parsed.version === undefined ? 1 : parsed.version
  if (typeof detectedVersion !== 'number' || !Number.isInteger(detectedVersion) || detectedVersion < 1) {
    throw new Error('The project file has an invalid version number.')
  }
  if (detectedVersion > CURRENT_PROJECT_VERSION) {
    throw new Error(`This project was created with a newer ROOMCRAFT format (v${detectedVersion}). Update ROOMCRAFT to open it.`)
  }

  let version: number = detectedVersion
  let data: Record<string, unknown> = parsed
  const originalVersion = version
  while (version < CURRENT_PROJECT_VERSION) {
    const migrate = migrations[version]
    if (!migrate) throw new Error(`No migration is available from project format v${version}.`)
    data = migrate(data)
    version = data.version as number
  }

  if (!Array.isArray(data.parts)) throw new Error('The project does not contain a valid objects list.')
  if (!isRecord(data.room)) throw new Error('The project does not contain valid room settings.')

  const ids = new Set<number>()
  const parts = data.parts.map((raw, index): ProjectPart => {
    if (!isRecord(raw)) throw new Error(`Object ${index + 1} is invalid.`)
    if (!isFiniteNumber(raw.id) || !Number.isInteger(raw.id) || ids.has(raw.id)) {
      throw new Error(`Object ${index + 1} has a missing, invalid or duplicate ID.`)
    }
    ids.add(raw.id)
    const type = raw.type
    if (type !== 'box' && type !== 'sphere' && type !== 'cylinder' && type !== 'model') {
      throw new Error(`Object ${index + 1} has an unsupported type.`)
    }
    const size = tuple3(raw.size, [100, 100, 100], `object ${index + 1} dimensions`)
    if (size.some(value => value <= 0)) throw new Error(`Object ${index + 1} has dimensions less than or equal to zero.`)
    const position = tuple3(raw.position, [0, size[1] / 2, 0], `object ${index + 1} position`)
    const rotation = tuple3(raw.rotation, [0, 0, 0], `object ${index + 1} rotation`)
    if (type === 'model' && typeof raw.modelUrl !== 'string') {
      throw new Error(`Imported model "${String(raw.name ?? index + 1)}" has no embedded model data.`)
    }
    return {
      ...raw,
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name : `Object ${index + 1}`,
      type,
      size,
      position,
      rotation,
      color: typeof raw.color === 'string' ? raw.color : '#bd9568',
      ...(typeof raw.modelUrl === 'string' ? { modelUrl: raw.modelUrl } : {}),
      ...(typeof raw.fileName === 'string' ? { fileName: raw.fileName } : {}),
    } as ProjectPart
  })

  const photos: ProjectPhoto[] = Array.isArray(data.photos) ? data.photos.map((raw, index) => {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string' ||
      typeof raw.dataUrl !== 'string' || !raw.dataUrl.startsWith('data:image/') ||
      typeof raw.addedAt !== 'string') {
      throw new Error(`Reference photo ${index + 1} is invalid.`)
    }
    return { id: raw.id, name: raw.name, dataUrl: raw.dataUrl, addedAt: raw.addedAt }
  }) : []

  const room = data.room
  const shape = room.shape
  if (shape !== 'rectangle' && shape !== 'square' && shape !== 'narrow' && shape !== 'l-shape') {
    throw new Error('The room has an unsupported shape.')
  }
  for (const key of ['width', 'depth', 'height'] as const) {
    if (!isFiniteNumber(room[key]) || room[key] <= 0) throw new Error(`Room ${key} must be a positive number.`)
  }

  return {
    projectName: typeof data.projectName === 'string' && data.projectName.trim()
      ? data.projectName
      : 'Untitled project',
    parts,
    room: { ...room, shape, width: room.width as number, depth: room.depth as number, height: room.height as number } as ProjectRoom,
    photos,
    migrated: originalVersion !== CURRENT_PROJECT_VERSION,
  }
}
