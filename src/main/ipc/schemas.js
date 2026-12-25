/**
 * Zod schemas for IPC input validation. Use parseOrDefault to get safe defaults instead of throwing.
 * @module main/ipc/schemas
 */

const { z } = require('zod');

/** Non-empty string, max 16k chars to avoid huge payloads */
const requiredString = z.string().min(1).max(16 * 1024);
const safeString = z.string().max(16 * 1024).optional().nullable();

/** Path: string, no null bytes, reasonable length */
const pathSchema = z.string().min(1).max(4096).refine(v => !v.includes('\0'), 'Path must not contain null bytes');

/** Valid baud rate */
const baudRate = z.union([
  z.number().int().min(300).max(2000000),
  z.coerce.number().int().min(300).max(2000000)
]).optional().default(115200);

const schemas = {
  arduinoCompile: z.object({ sketchPath: requiredString, boardFQBN: requiredString }),
  arduinoUpload: z.object({ sketchPath: requiredString, boardFQBN: requiredString, port: requiredString }),
  serialConnect: z.object({ port: requiredString, baudRate }),
  serialSend: z.object({ data: z.string().optional().default('') }),
  folderList: z.object({ dirPath: pathSchema }),
  fileRead: z.object({ filePath: pathSchema }),
  // A file name, not a path: no separators, no walking up, no hidden files.
  fileNew: z.object({ dirPath: pathSchema, name: z.string().trim().min(1).max(120).regex(/^[^./\\][^/\\]*$/, 'Choose a name without / or \\ that does not start with a dot') }),
  fileRename: z.object({ filePath: pathSchema, name: z.string().trim().min(1).max(120).regex(/^[^./\\][^/\\]*$/, 'Choose a name without / or \\ that does not start with a dot') }),
  fileDelete: z.object({ filePath: pathSchema }),
  fileSave: z.object({ filePath: pathSchema, content: z.string().max(2 * 1024 * 1024) }),
  libFind: z.object({ query: safeString.default(''), fqbn: safeString.default('') }),
  libAdd: z.object({ name: requiredString, version: safeString.default('') }),
  libMissing: z.object({ code: z.string().max(400000).default(''), fqbn: safeString.default('') }),
  libInstall: z.object({ libSpec: requiredString }),
  shellOpenExternal: z.object({ url: z.string().refine(u => u.startsWith('http://') || u.startsWith('https://'), 'Invalid URL') }),
  shellShowItem: z.object({ fullPath: pathSchema }),
  aiProcessQuery: z.object({
    query: requiredString,
    context: z.record(z.unknown()).optional().default({}),
    mode: z.enum(['build', 'learn']).optional().default('build')
  }),
  aiExecuteTool: z.object({ toolName: requiredString, args: z.record(z.unknown()).optional().default({}) }),
  problemDetails: z.object({ crashId: z.string().max(120).regex(/^[\w-]+$/).optional().nullable() }),
  problemReport: z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(5000).optional().default(''),
    includeDetails: z.boolean().optional().default(true),
    crashId: z.string().max(120).regex(/^[\w-]+$/).optional().nullable()
  }),
  learningChecked: z.object({ ok: z.boolean(), problems: z.array(z.string().max(2000)).max(20).optional().default([]), checks: z.number().int().min(0).max(1000).optional().default(0) }),
  partRequest: z.object({ query: z.string().trim().min(1).max(120) }),
  // Arduino sketch folder names: a letter or digit, then letters, digits and _ (max 63).
  projectCreate: z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_]{0,50}$/, 'Project names are letters, digits and underscores') }),
  exampleCreate: z.object({
    name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/, 'Example names are lower-case letters, digits and dashes'),
    code: z.string().min(1).max(512 * 1024),
    diagram: z.string().min(2).max(4 * 1024 * 1024)
  }),
  diagramSave: z.object({
    content: z.string().min(2).max(4 * 1024 * 1024),
    suggestedName: z.string().max(255).refine(v => !/[\\/\0]/.test(v), 'Invalid file name')
  }),
  aiGenerateCircuit: z.object({
    code: z.string().min(1).max(256 * 1024),
    board: z.string().min(1).max(4096),
    catalog: z.string().max(256 * 1024).optional().default(''),
    parts: z.array(z.string().max(120)).max(100).optional().default([])
  })
};

/**
 * Parse value with the given schema. Returns safe default on failure instead of throwing.
 * @param {z.ZodType} schema - Zod schema (e.g. schemas.arduinoCompile)
 * @param {unknown} value - Value to parse
 * @param {{ success: boolean, error?: string }} defaultResult - Returned when validation fails
 * @returns {{ ok: true, data: unknown } | { ok: false, error: string, defaultResult: { success: boolean } }}
 */
function parseOrDefault(schema, value, defaultResult = { success: false, error: 'Invalid input' }) {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  // Extract actual field-level error messages from Zod issues
  const message = result.error.issues.map(i => i.message).join(', ') || 'Validation failed';
  return { ok: false, error: message, defaultResult };
}

module.exports = { schemas, parseOrDefault };
