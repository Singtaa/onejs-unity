/**
 * Where everything is: the USS cascade, then Yoga, the flexbox engine UI
 * Toolkit also lays out with, then translate and scale on top.
 */

import Yoga, * as Y from "yoga-layout"
import { Rect } from "./elements.mjs"
import { breakLines, ESTIMATE, lineWidth, readFont } from "./font.mjs"
import { expand, matters, resolveVars, Styles } from "./uss.mjs"

// What the default runtime theme does to a control's size, roughly. An app's
// sheets come after it.
const THEME = `
.unity-button { margin: 1px 3px; padding: 1px 6px; border-width: 1px; }
.unity-label { padding: 1px 2px; }
.unity-base-field { flex-direction: row; margin: 1px 3px; }
.unity-base-field__label { min-width: 120px; padding: 1px 2px; }
.unity-base-field__input { flex-grow: 1; flex-direction: row; min-height: 18px; }
.unity-base-text-field__input { padding: 1px 2px; border-width: 1px; }
.unity-toggle__input { flex-grow: 0; }
.unity-toggle__checkmark { width: 16px; height: 16px; }
.unity-radio-button-group__container { flex-direction: column; }
.unity-scroll-view__content-viewport { flex-grow: 1; overflow: hidden; }
.unity-scroll-view__content-container { flex-shrink: 0; }
.unity-scroll-view__content-container--horizontal { flex-direction: row; align-self: flex-start; }
`
const INHERITED = ["fontSize", "letterSpacing", "whiteSpace", "visibility", "unityFontDefinition", "unityFont", "fontFamily"]
const START = { fontSize: { v: 12, u: "px" }, whiteSpace: "normal", visibility: "visible" }

const FLEX = {
    flexDirection: ["setFlexDirection", { column: Y.FlexDirection.Column, "column-reverse": Y.FlexDirection.ColumnReverse, row: Y.FlexDirection.Row, "row-reverse": Y.FlexDirection.RowReverse }],
    flexWrap: ["setFlexWrap", { nowrap: Y.Wrap.NoWrap, wrap: Y.Wrap.Wrap, "wrap-reverse": Y.Wrap.WrapReverse }],
    position: ["setPositionType", { relative: Y.PositionType.Relative, absolute: Y.PositionType.Absolute }],
    display: ["setDisplay", { flex: Y.Display.Flex, none: Y.Display.None }],
    overflow: ["setOverflow", { visible: Y.Overflow.Visible, hidden: Y.Overflow.Hidden }],
    justifyContent: ["setJustifyContent", { "flex-start": Y.Justify.FlexStart, center: Y.Justify.Center, "flex-end": Y.Justify.FlexEnd,
        "space-between": Y.Justify.SpaceBetween, "space-around": Y.Justify.SpaceAround, "space-evenly": Y.Justify.SpaceEvenly }],
}
const ALIGN = { auto: Y.Align.Auto, "flex-start": Y.Align.FlexStart, center: Y.Align.Center, "flex-end": Y.Align.FlexEnd, stretch: Y.Align.Stretch }
for (const [key, set] of [["alignItems", "setAlignItems"], ["alignSelf", "setAlignSelf"], ["alignContent", "setAlignContent"]]) FLEX[key] = [set, ALIGN]

const SIZES = { width: "setWidth", height: "setHeight", minWidth: "setMinWidth", minHeight: "setMinHeight", maxWidth: "setMaxWidth", maxHeight: "setMaxHeight", flexBasis: "setFlexBasis" }
const EDGES = { Left: Y.Edge.Left, Top: Y.Edge.Top, Right: Y.Edge.Right, Bottom: Y.Edge.Bottom }

export class Layout {
    constructor(world) {
        this.world = world
        this.styles = new Styles((what) => world.note(what))
        this.styles.add("(theme)", THEME)
        this.config = Yoga.Config.create()
        this.config.setPointScaleFactor(1)
    }

    /** Styles and places every element under the root. Returns those whose box changed. */
    run() {
        const { root, size } = this.world
        const moved = []
        this.#style(root, START, {})
        const node = this.#node(root)
        node.setWidth(size.width)
        node.setHeight(size.height)
        node.calculateLayout(size.width, size.height, Y.Direction.LTR)
        this.#place(root, node, 0, 0, 1, 1, moved)
        node.freeRecursive()
        return moved
    }

    #state = (el, state) => {
        const { root, focused } = this.world
        if (state === "root") return el === root
        if (state === "focus") return el === focused
        if (state === "enabled") return el.enabledInHierarchy
        if (state === "disabled") return !el.enabledInHierarchy
        if (state === "checked") return el._value === true
        return state === "inactive"
    }

    #style(el, inherited, vars) {
        const style = {}
        for (const key of INHERITED) if (inherited[key] !== undefined) style[key] = inherited[key]
        const decls = this.styles.match(el, this.#state)
        const own = decls.filter(([name]) => name.startsWith("--"))
        if (own.length) {
            vars = { ...vars }
            for (const [name, value] of own) vars[name] = value
        }
        for (const [name, raw] of decls) {
            if (name.startsWith("--")) continue
            const value = resolveVars(raw, vars)
            // A color with no value is looks, which this never claims to check.
            const asked = expand(name, value ?? "")
            for (const [key, v] of asked) {
                if (v === undefined) this.world.note(`${name}: ${raw}${value === null ? " (no value for the variable)" : ""}`)
                else this.#put(style, key, v, inherited)
            }
        }
        for (const key in el._inline) if (matters(key)) this.#put(style, key, el._inline[key], inherited)
        el._computed = style
        if (style.fontSize.u === "%") style.fontSize = { v: inherited.fontSize.v * style.fontSize.v / 100, u: "px" }
        for (const kid of el._kids) this.#style(kid, style, vars)
    }

    #put(style, key, value, inherited) {
        if (value === "initial") {
            if (key in START) style[key] = START[key]
            else delete style[key]
        } else if (key === "fontSize" && typeof value !== "object") style[key] = inherited[key]
        else style[key] = value
    }

    #node(el) {
        const s = el._computed
        const node = Yoga.Node.create(this.config)
        // UI Toolkit's own starting values, where they differ from Yoga's.
        node.setFlexShrink(s.flexShrink ?? 1)
        node.setFlexGrow(s.flexGrow ?? 0)
        for (const key in FLEX) if (s[key] !== undefined) node[FLEX[key][0]](FLEX[key][1][s[key]])
        for (const key in SIZES) if (s[key] !== undefined) {
            const v = given(s[key])
            node[SIZES[key]](v === "auto" && /^m/.test(key) ? undefined : v)
        }
        for (const side in EDGES) {
            const edge = EDGES[side]
            const margin = s[`margin${side}`], padding = s[`padding${side}`], border = s[`border${side}Width`], at = s[side.toLowerCase()]
            if (margin !== undefined) node.setMargin(edge, given(margin))
            if (padding?.v !== undefined) node.setPadding(edge, given(padding))
            if (border?.v !== undefined) node.setBorder(edge, border.v)
            if (at?.v !== undefined) node.setPosition(edge, given(at))
        }
        if (el._kids.length) el._kids.forEach((kid, i) => node.insertChild(this.#node(kid), i))
        else if (el._isText && el._text !== "") {
            node.setMeasureFunc((width, widthMode, height, heightMode) => {
                const max = widthMode === Y.MeasureMode.Undefined ? Infinity : width
                const text = this.measure(el, max)
                return {
                    width: widthMode === Y.MeasureMode.Exactly ? width : Math.min(max, Math.ceil(text.width)),
                    height: heightMode === Y.MeasureMode.Exactly ? height : Math.ceil(text.height),
                }
            })
        }
        return node
    }

    /** The size an element's text needs, wrapped at `max` when it wraps. */
    measure(el, max) {
        const s = el._computed
        const font = this.#font(s), size = s.fontSize.v, spacing = s.letterSpacing?.v ?? 0
        const lines = breakLines(font, el._text, size, spacing, s.whiteSpace === "normal" || s.whiteSpace === "pre-wrap" ? max : Infinity)
        return { exact: font.exact, width: Math.max(...lines.map((l) => lineWidth(font, l, size, spacing))), height: lines.length * font.line * size }
    }

    #font(s) {
        const given = s.unityFontDefinition ?? s.fontFamily ?? s.unityFont
        if (given === undefined) return ESTIMATE
        const file = typeof given === "string" ? this.world.appFile(given) : given?.file
        const font = file ? readFont(file) : null
        if (!font) this.world.note(`a font (${typeof given === "string" ? given : file ?? "no file known"}): its text is measured with Arial's widths`)
        return font ?? ESTIMATE
    }

    #place(el, node, x, y, sx, sy, moved) {
        const box = node.getComputedLayout()
        const s = el._computed
        let left = x + box.left * sx, top = y + box.top * sy
        if (s.translate) {
            const [tx, ty] = s.translate
            left += (tx.u === "%" ? box.width * tx.v / 100 : tx.v) * sx
            top += (ty.u === "%" ? box.height * ty.v / 100 : ty.v) * sy
        }
        if (s.scale) {
            // About the middle, UI Toolkit's own transform-origin.
            left += box.width * sx * (1 - s.scale[0]) / 2
            top += box.height * sy * (1 - s.scale[1]) / 2
            sx *= s.scale[0]
            sy *= s.scale[1]
        }
        if (el._owner && el._owner._content === el) {
            left -= el._owner._offset.x * sx
            top -= el._owner._offset.y * sy
        }
        const old = el._rect
        el._rect = new Rect(left, top, box.width * sx, box.height * sy)
        el._scaleX = sx
        el._scaleY = sy
        el._inner = {
            width: box.width - ["Left", "Right"].reduce((n, e) => n + node.getComputedPadding(EDGES[e]) + node.getComputedBorder(EDGES[e]), 0),
            height: box.height - ["Top", "Bottom"].reduce((n, e) => n + node.getComputedPadding(EDGES[e]) + node.getComputedBorder(EDGES[e]), 0),
        }
        if (old.x !== el._rect.x || old.y !== el._rect.y || old.width !== el._rect.width || old.height !== el._rect.height) moved.push([el, old])
        el._kids.forEach((kid, i) => this.#place(kid, node.getChild(i), left, top, sx, sy, moved))
    }
}

const given = (v) => v === "auto" ? "auto" : v.u === "%" ? `${v.v}%` : v.v
