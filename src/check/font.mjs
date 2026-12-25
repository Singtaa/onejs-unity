/**
 * Text widths. From a font file, its own advance widths (cmap and hmtx). With
 * no file, Arial's, close to Unity's default font: good enough to lay a text
 * out, and marked as an estimate so nothing is reported from it.
 */

import fs from "node:fs"

const files = new Map()

/** A font's widths and line height in ems, or null when the file is not a font this reads. */
export function readFont(file) {
    if (!files.has(file)) {
        let font = null
        try {
            font = parse(fs.readFileSync(file))
        } catch {}
        files.set(file, font)
    }
    return files.get(file)
}

function parse(b) {
    let at = 0
    if (b.toString("latin1", 0, 4) === "ttcf") at = b.readUInt32BE(12)
    const tables = {}
    for (let i = 0, n = b.readUInt16BE(at + 4); i < n; i++) {
        const r = at + 12 + i * 16
        tables[b.toString("latin1", r, r + 4)] = b.readUInt32BE(r + 8)
    }
    const { head, hhea, hmtx, cmap } = tables
    if (!head || !hhea || !hmtx || !cmap) return null
    const em = b.readUInt16BE(head + 18)
    const count = b.readUInt16BE(hhea + 34)
    const line = (b.readInt16BE(hhea + 4) - b.readInt16BE(hhea + 6) + b.readInt16BE(hhea + 8)) / em
    const glyphOf = readCmap(b, cmap)
    if (!glyphOf) return null
    const advance = (glyph) => b.readUInt16BE(hmtx + Math.min(glyph, count - 1) * 4) / em
    return { exact: true, line, width: (code) => advance(glyphOf(code)) }
}

function readCmap(b, cmap) {
    let four = 0, twelve = 0
    for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
        const sub = cmap + b.readUInt32BE(cmap + 4 + i * 8 + 4)
        const format = b.readUInt16BE(sub)
        if (format === 4) four = sub
        if (format === 12) twelve = sub
    }
    if (twelve) {
        const n = b.readUInt32BE(twelve + 12)
        return (code) => {
            for (let i = 0; i < n; i++) {
                const g = twelve + 16 + i * 12
                const start = b.readUInt32BE(g)
                if (code >= start && code <= b.readUInt32BE(g + 4)) return b.readUInt32BE(g + 8) + code - start
            }
            return 0
        }
    }
    if (!four) return null
    const segX2 = b.readUInt16BE(four + 6)
    const ends = four + 14, starts = ends + segX2 + 2, deltas = starts + segX2, offsets = deltas + segX2
    return (code) => {
        for (let i = 0; i < segX2; i += 2) {
            if (code > b.readUInt16BE(ends + i)) continue
            const start = b.readUInt16BE(starts + i)
            if (code < start) return 0
            const delta = b.readUInt16BE(deltas + i), offset = b.readUInt16BE(offsets + i)
            if (offset === 0) return (code + delta) & 0xffff
            const glyph = b.readUInt16BE(offsets + i + offset + (code - start) * 2)
            return glyph === 0 ? 0 : (glyph + delta) & 0xffff
        }
        return 0
    }
}

// Arial's advance widths, thousandths of an em, for the characters from space to ~.
const ARIAL = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]

export const ESTIMATE = {
    exact: false,
    line: 1.15,
    width: (code) => (code > 0x2e80 ? 1 : (ARIAL[code - 32] ?? 556) / 1000),
}

/** One line's width in pixels. */
export function lineWidth(font, text, size, spacing = 0) {
    let w = 0
    for (const char of text) w += font.width(char.codePointAt(0)) * size + spacing
    return w
}

/** The lines a text takes: its own line breaks, and wrapped at `max` when it wraps. */
export function breakLines(font, text, size, spacing, max) {
    const lines = []
    for (const hard of text.replace(/<\/?[a-z][^<>]*>/gi, "").split("\n")) {
        if (max === Infinity) {
            lines.push(hard)
            continue
        }
        let line = ""
        for (const word of hard.split(" ")) {
            const longer = line === "" ? word : `${line} ${word}`
            // Half a pixel of slack: layout hands back the width it was given, rounded.
            if (line === "" || lineWidth(font, longer, size, spacing) <= max + 0.5) line = longer
            else {
                lines.push(line)
                line = word
            }
        }
        lines.push(line)
    }
    return lines
}
