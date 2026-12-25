/**
 * What is on the screen, in words: the outline the report prints, a control's
 * short name, and the faults a box can have.
 */

/** A ref-like view of an element, for scripts and for --json. */
export function describe(world, el) {
    const { x, y, width, height } = el._rect
    const found = {
        type: el._type,
        text: nameOf(el),
        name: el.name,
        classes: [...el._classes],
        rect: { x: round(x), y: round(y), width: round(width), height: round(height) },
        focusable: el.focusable,
        focused: world.focused === el,
        enabled: el.enabledInHierarchy,
        ...(el._value === undefined ? {} : { value: el._value }),
    }
    // For a script that wants the element itself. Not enumerable, since --json cannot print a graph.
    return Object.defineProperty(found, "element", { value: el })
}

const round = (n) => Math.round(n * 10) / 10
const cut = (text, max = 60) => text.length > max ? `${text.slice(0, max - 3)}...` : text
const isField = (el) => el._value !== undefined

/** Whether it can be seen, as far as styles say. */
export function visible(world, el) {
    if (!world.shown(el)) return false
    for (let e = el; e; e = e._up) if (e._computed?.opacity === 0) return false
    return true
}

const hides = (el) => el._computed?.display === "none" || el._computed?.visibility === "hidden" || el._computed?.opacity === 0

/** Every text that shows under an element, its own first. */
export function textsIn(el) {
    if (hides(el)) return []
    const found = el._text.trim() && el._isText ? [el._text] : []
    for (const kid of el._kids) found.push(...textsIn(kid))
    return found
}

/** Whether other controls are in it, whose texts are theirs and not its name. */
const holdsControls = (el) => !isField(el) && el._kids.some((kid) => kid.focusable || holdsControls(kid))

/** What to call an element: its text or the texts in it, else its name, or a class of its own. */
export function nameOf(el) {
    if (isField(el) && el.label) return el.label
    const texts = holdsControls(el) ? [] : textsIn(el)
    if (texts.length) return cut(texts.slice(0, 3).join(" | "))
    if (el._type === "TextField" && el.textEdition.placeholder) return el.textEdition.placeholder
    if (el.name) return `#${el.name}`
    const own = [...el._classes].find((c) => !c.startsWith("unity-"))
    return own ? `.${own}` : ""
}

/** A control as one short line: [Button "Play"]. */
export function label(el) {
    const type = el._type === "VisualElement" ? "View" : el._type
    const name = nameOf(el)
    const value = isField(el) ? ` = ${JSON.stringify(el._value)}` : ""
    return `[${type}${name ? ` ${/^[#.]/.test(name) ? name : JSON.stringify(name)}` : ""}${value}]`
}

const PRESS = ["click", "pointerdown", "pointerup", "navigationsubmit", "mousedown"]
export function answersPresses(world, el) {
    const types = world.handlers.get(el.__csHandle)
    return !!types && PRESS.some((t) => types.get(t)?.size > 0)
}

const size = (el) => `${Math.round(el._rect.width)}x${Math.round(el._rect.height)} at ${Math.round(el._rect.x)},${Math.round(el._rect.y)}`

/** The screen as lines, indented by what contains what. */
export function outline(world) {
    const lines = []
    const walk = (el, depth, within) => {
        if (!visible(world, el)) return
        let inner = depth, inside = within
        const control = (el.focusable || answersPresses(world, el)) && el !== world.root
        const at = lines.length
        if (control) {
            const state = `${world.focused === el ? "  <- focused" : ""}${el.enabledInHierarchy ? "" : "  disabled"}`
            lines.push(`${"  ".repeat(depth)}${label(el)} ${size(el)}${state}`)
            inner++
            // The first texts are the control's name already.
            inside = { named: isField(el) ? Infinity : holdsControls(el) ? 0 : 3 }
        } else if (el._isText && el._text.trim()) {
            if (inside.named > 0) inside.named--
            else lines.push(`${"  ".repeat(depth)}${JSON.stringify(cut(el._text, 100))}`)
        } else if (el.name || el._type === "ScrollView" || el._type.includes(".")) {
            lines.push(`${"  ".repeat(depth)}${el._type === "VisualElement" ? "View" : el._type}${el.name ? ` #${el.name}` : ""}`)
            inner++
        }
        const head = lines.length
        for (const kid of el._kids) walk(kid, inner, inside)
        // A named box with nothing in it to say is not worth its line.
        if (!control && !(el._isText && el._text) && lines.length === head) lines.length = at
    }
    walk(world.root, 0, { named: 0 })
    return lines
}

/** Boxes that cannot be right: no size, off the screen, or a text that does not fit. */
export function faults(world) {
    const found = []
    const { width, height } = world.size
    for (const el of world.all()) {
        if (!visible(world, el)) continue
        const r = el._rect
        const control = (el.focusable || answersPresses(world, el)) && !(el._classes.has("unity-list-view") || el._isRadioGroup)
        const text = el._isText && el._text.trim() !== ""
        if (!control && !text) continue
        const what = control ? label(el) : JSON.stringify(cut(el._text))
        if (r.width < 1 || r.height < 1) {
            found.push({ kind: "no size", what, where: size(el) })
            continue
        }
        if (!inScroll(el)) {
            if (r.x >= width || r.y >= height || r.xMax <= 0 || r.yMax <= 0) found.push({ kind: "outside the screen", what, where: size(el) })
            else if (r.x < -1 || r.y < -1 || r.xMax > width + 1 || r.yMax > height + 1) found.push({ kind: "partly outside the screen", what, where: size(el) })
        }
        if (text && el._kids.length === 0) {
            const { width: w, height: h } = el._inner
            const needs = world.layout.measure(el, w)
            // Only a font read from its file is measured well enough to say so.
            if (needs.exact && needs.width > w + 1) found.push({ kind: "text too wide", what: JSON.stringify(cut(el._text)), where: `needs ${Math.ceil(needs.width)}, has ${Math.floor(w)}` })
            else if (needs.exact && needs.height > h + 2) found.push({ kind: "text too tall", what: JSON.stringify(cut(el._text)), where: `needs ${Math.ceil(needs.height)}, has ${Math.floor(h)}` })
        }
    }
    return found
}

/** The ScrollView it is in, if any. */
export function inScroll(el) {
    for (let e = el._up; e; e = e._up) if (e._owner) return e._owner
    return null
}
