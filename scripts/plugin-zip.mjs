import fs from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

/** A standard UTF-8 ZIP writer, using only Node's built-in CRC and deflate implementations. */
export async function writePluginZip(directory, output) {
  const entries = []
  async function visit(current, prefix) {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const source = path.join(current, entry.name)
      const name = `${prefix}/${entry.name}`
      if (entry.isSymbolicLink()) throw new Error('Cannot package symbolic links')
      if (entry.isDirectory()) await visit(source, name)
      else if (entry.isFile()) entries.push({ source, name })
    }
  }
  await visit(directory, path.basename(directory))
  if (entries.length > 65535) throw new Error('Plugin ZIP has too many files')
  const local = [], central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const body = await fs.readFile(entry.source)
    const compressed = deflateRawSync(body)
    const checksum = crc32(body)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6); header.writeUInt16LE(8, 8)
    header.writeUInt16LE(33, 12) // 1980-01-01, deterministic ZIP timestamp
    header.writeUInt32LE(checksum, 14); header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(body.length, 22); header.writeUInt16LE(name.length, 26)
    local.push(header, name, compressed)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0); record.writeUInt16LE(0x0314, 4); record.writeUInt16LE(20, 6); record.writeUInt16LE(0x0800, 8); record.writeUInt16LE(8, 10)
    record.writeUInt16LE(33, 14)
    record.writeUInt32LE(checksum, 16); record.writeUInt32LE(compressed.length, 20); record.writeUInt32LE(body.length, 24); record.writeUInt16LE(name.length, 28)
    const mode = /\/scripts\/(?:voxel|office|dashboard|statusline|mcp)\.mjs$/.test(entry.name) ? 0o100755 : 0o100644
    record.writeUInt32LE((mode << 16) >>> 0, 38); record.writeUInt32LE(offset, 42)
    central.push(record, name)
    offset += header.length + name.length + compressed.length
  }
  const directoryBody = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directoryBody.length, 12); end.writeUInt32LE(offset, 16)
  await fs.writeFile(output, Buffer.concat([...local, directoryBody, end]))
  return output
}
