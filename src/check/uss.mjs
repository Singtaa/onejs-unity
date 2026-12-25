/**
 * USS as far as layout needs it: rules, selectors (type, class, #name, the
 * descendant and child combinators, the state classes), var(), and values in
 * one plain form shared with inline styles:
 *
 *   { v, u }      a length, u is "px" or "%"
 *   number        flex-grow, opacity, scale
 *   "flex-start"  a keyword, as USS writes it
 *
 * What it reads and cannot use it hands to `note`, for the report to list.
 */

const LENGTHS = new Set(["width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
    "top", "right", "bottom", "left", "marginTop", "marginRight", "marginBottom", "marginLeft",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "flexBasis", "fontSize", "letterSpacing",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"])
const NUMBERS = new Set(["flexGrow", "flexShrink", "opacity"])
// The C# enums' members in order, for a style set to an enum's number.
const KEYWORDS = {
    display: ["flex", "none"],
    visibility: ["visible", "hidden"],
    position: ["relative", "absolute"],
    overflow: ["visible", "hidden"],
    flexDirection: ["column", "column-reverse", "row", "row-reverse"],
    flexWrap: ["nowrap", "wrap", "wrap-reverse"],
    alignItems: ["auto", "flex-start", "center", "flex-end", "stretch"],
    alignSelf: ["auto", "flex-start", "center", "flex-end", "stretch"],
    alignContent: ["auto", "flex-start", "center", "flex-end", "stretch"],
    justifyContent: ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"],
    whiteSpace: ["normal", "nowrap", "pre", "pre-wrap"],
}
const FONTS = new Set(["unityFontDefinition", "unityFont", "fontFamily"])
const SIDES = ["Top", "Right", "Bottom", "Left"]

/** Whether a property has any part in where things are. The rest is looks, which this check does not judge. */
export const matters = (key) => LENGTHS.has(key) || NUMBERS.has(key) || key in KEYWORDS || FONTS.has(key) ||
    key === "translate" || key === "scale"

const camel = (name) => name.replace(/^-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase())

/** Splits at `sep` outside brackets and quotes. */
function splitOutside(text, sep) {
    const parts = []
    let depth = 0, quote = "", from = 0
    for (let i = 0; i < text.length; i++) {
        const c = text[i]
        if (quote) {
            if (c === quote) quote = ""
        } else if (c === "\"" || c === "'") quote = c
        else if (c === "(" || c === "[") depth++
        else if (c === ")" || c === "]") depth--
        else if (depth === 0 && (sep === " " ? /\s/.test(c) : c === sep)) {
            parts.push(text.slice(from, i))
            from = i + 1
        }
    }
    parts.push(text.slice(from))
    return parts.map((p) => p.trim()).filter(Boolean)
}

/** A stylesheet's rules, each `{ parts, weight, decls }` with one selector. */
export function parseSheet(text, note) {
    const rules = []
    const body = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@import[^;]*;/g, (at) => {
        note(at.trim())
        return ""
    })
    for (const [, selectors, block] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const decls = []
        for (const line of splitOutside(block, ";")) {
            const colon = line.indexOf(":")
            if (colon > 0) decls.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()])
        }
        for (const selector of splitOutside(selectors, ",")) {
            const parts = parseSelector(selector)
            if (!parts) {
                note(`selector ${selector}`)
                continue
            }
            let weight = 0
            for (const p of parts) weight += (p.name ? 10000 : 0) + (p.classes.length + p.states.length) * 100 + (p.type ? 1 : 0)
            rules.push({ parts, weight, decls })
        }
    }
    return rules
}

const STATES = new Set(["root", "hover", "active", "inactive", "focus", "disabled", "enabled", "checked", "selected"])

/** Compound selectors, rightmost last; `child` marks one joined to the one before it by ">". */
function parseSelector(text) {
    const parts = []
    let child = false
    for (const token of text.replace(/>/g, " > ").trim().split(/\s+/)) {
        if (token === ">") {
            child = true
            continue
        }
        const part = { type: null, name: null, classes: [], states: [], child }
        child = false
        const pieces = token.match(/\*|[.#:]?(?:\\.|[\w-])+/g)
        if (!pieces || pieces.join("") !== token) return null
        for (const piece of pieces) {
            const word = piece.replace(/\\(.)/g, "$1")
            if (word[0] === ".") part.classes.push(word.slice(1))
            else if (word[0] === "#") part.name = word.slice(1)
            else if (word[0] === ":") {
                if (!STATES.has(word.slice(1))) return null
                part.states.push(word.slice(1))
            } else if (word !== "*") part.type = word
        }
        parts.push(part)
    }
    return parts.length ? parts : null
}

/** Every loaded sheet, looked up by what a rule's last part names. */
export class Styles {
    constructor(note) {
        this.note = note
        this.sheets = new Map()
        this.index = null
    }

    add(name, text) {
        // Compiling a sheet again under its name replaces it, in its old place.
        this.sheets.set(name, parseSheet(text, (what) => this.note(`${name}: ${what}`)))
        this.index = null
    }

    remove(name) {
        this.index = null
        return this.sheets.delete(name)
    }

    /** The element's declarations, weakest first. */
    match(el, stateOf) {
        if (!this.index) {
            this.index = new Map()
            let order = 0
            for (const rules of this.sheets.values()) {
                for (const rule of rules) {
                    const last = rule.parts.at(-1)
                    const key = last.classes.length ? `.${last.classes[0]}` : last.name ? `#${last.name}` : last.type ?? "*"
                    if (!this.index.has(key)) this.index.set(key, [])
                    this.index.get(key).push({ ...rule, order: order++ })
                }
            }
        }
        const found = []
        const look = (key) => {
            for (const rule of this.index.get(key) ?? []) if (matches(rule.parts, el, stateOf)) found.push(rule)
        }
        for (const c of el._classes) look(`.${c}`)
        if (el.name) look(`#${el.name}`)
        look(el._type)
        look("*")
        return found.sort((a, b) => a.weight - b.weight || a.order - b.order).flatMap((rule) => rule.decls)
    }
}

function matches(parts, el, stateOf, at = parts.length - 1) {
    const p = parts[at]
    if (p.type && p.type !== el._type) return false
    if (p.name && p.name !== el.name) return false
    for (const c of p.classes) if (!el._classes.has(c)) return false
    for (const s of p.states) if (!stateOf(el, s)) return false
    if (at === 0) return true
    for (let up = el._up; up; up = up._up) {
        if (matches(parts, up, stateOf, at - 1)) return true
        if (p.child) return false
    }
    return false
}

/** `var(--x, fallback)` replaced from `vars`; null when a variable has no value. */
export function resolveVars(value, vars, depth = 0) {
    if (!value.includes("var(")) return value
    if (depth > 20) return null
    const at = value.indexOf("var(")
    let end = at + 4
    for (let open = 1; end < value.length && open > 0; end++) {
        if (value[end] === "(") open++
        if (value[end] === ")") open--
    }
    const inner = value.slice(at + 4, end - 1)
    const comma = inner.indexOf(",")
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim()
    const put = vars[name] ?? (comma < 0 ? null : inner.slice(comma + 1).trim())
    if (put === null) return null
    return resolveVars(value.slice(0, at) + put + value.slice(end), vars, depth + 1)
}

/** One USS declaration as longhand entries in plain form. `undefined` values could not be read. */
export function expand(property, value) {
    const key = camel(property)
    const words = splitOutside(value, " ")
    const box = (name) => {
        const [t, r = t, b = t, l = r] = words
        return [t, r, b, l].map((w, i) => [name(SIDES[i]), readLength(w)])
    }
    if (key === "margin" || key === "padding") return box((side) => key + side)
    if (key === "borderWidth") return box((side) => `border${side}Width`)
    if (key === "flex") {
        if (value === "none") return [["flexGrow", 0], ["flexShrink", 0], ["flexBasis", "auto"]]
        if (value === "auto") return [["flexGrow", 1], ["flexShrink", 1], ["flexBasis", "auto"]]
        const [grow, shrink = "1", basis = "0px"] = words
        return [["flexGrow", readNumber(grow)], ["flexShrink", readNumber(shrink)], ["flexBasis", readLength(basis)]]
    }
    if (!matters(key)) return []
    if (value === "initial") return [[key, "initial"]]
    if (key === "translate") return [[key, value === "none" ? "initial" : pair(words.map(readLength), { v: 0, u: "px" })]]
    if (key === "scale") return [[key, value === "none" ? "initial" : pair(words.map(readNumber))]]
    if (LENGTHS.has(key)) return [[key, readLength(value)]]
    if (NUMBERS.has(key)) return [[key, readNumber(value)]]
    if (FONTS.has(key)) return [[key, value.match(/^(?:url|resource)\(["']?(.*?)["']?\)$/)?.[1]]]
    return [[key, KEYWORDS[key].includes(value) ? value : undefined]]
}

const pair = ([x, y = x], missing) => x === undefined || y === undefined ? undefined : [x, y ?? missing]

function readLength(text) {
    if (text === "auto" || text === "none") return "auto"
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%)?$/.exec(text)
    return m ? { v: Number(m[1]), u: m[2] ?? "px" } : undefined
}

function readNumber(text) {
    const n = Number(text)
    return text === "" || Number.isNaN(n) ? undefined : n
}

/**
 * An inline style's value, as StyleBridge.ApplyStyles is given it or as code
 * assigns it to `element.style`, in the same plain form.
 */
export function readInline(key, value) {
    if (!matters(key)) return value
    if (key === "translate" || key === "scale") {
        if (typeof value === "number") return [value, value]
        const xy = Array.isArray(value) ? value : [value?.x, value?.y]
        const each = key === "scale" ? xy.map((n) => typeof n === "number" ? n : undefined) : xy.map(length)
        return each.includes(undefined) ? undefined : each
    }
    if (LENGTHS.has(key)) return length(value)
    if (NUMBERS.has(key)) return typeof value === "number" ? value : undefined
    if (key in KEYWORDS) {
        if (typeof value === "number") return KEYWORDS[key][value]
        if (typeof value !== "string") return undefined
        const word = value.replace(/(?!^)([A-Z])/g, "-$1").toLowerCase().replace("no-wrap", "nowrap")
        return KEYWORDS[key].includes(word) ? word : undefined
    }
    return value
}

function length(value) {
    if (typeof value === "number") return { v: value, u: "px" }
    if (typeof value === "string") return readLength(value)
    if (value && typeof value.value === "number") return { v: value.value, u: value.unit === 1 ? "%" : "px" }
    // StyleKeyword: Undefined, Null, Auto, None, Initial.
    if (value && typeof value.keyword === "number") return value.keyword === 4 ? "initial" : "auto"
    return undefined
}
